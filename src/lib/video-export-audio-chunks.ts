import { corsMediaUrl } from "./cors-media-url";
import type { VideoStudioConfig } from "../types";
import { audioGainAtFrame, listTimelineAudio } from "./track-audio";
import { audioWindowForClip, audioWindowsForClip } from "./video-export-audio-window";
import { renderPitchPreserved } from "./pitch-preserve";
import { alignPitchWindow } from "./pitch-window-alignment";

const GAIN_POINTS = 256;

export async function createChunkedAudioMixer(config: VideoStudioConfig, signal?: AbortSignal, sampleRate = 48_000): Promise<{ render(start: number, end: number): Promise<AudioBuffer>; dispose(): void }> {
  const { Input, UrlSource, AudioBufferSink, ALL_FORMATS } = await import("mediabunny");
  const clips = listTimelineAudio(config);
  const sources = new Map<string, { input: InstanceType<typeof Input>; sink: InstanceType<typeof AudioBufferSink>; duration: number }>();
  const previousPitch = new Map<(typeof clips)[number], { buffer: AudioBuffer; expandedStart: number; expandedEnd: number; end: number; shift: number }>();
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    signal?.removeEventListener("abort", dispose);
    for (const source of sources.values()) source.input.dispose();
    sources.clear();
    previousPitch.clear();
  };
  signal?.addEventListener("abort", dispose, { once: true });
  try {
    const openSource = async (src: string) => {
      signal?.throwIfAborted();
      const existing = sources.get(src);
      if (existing) { sources.delete(src); sources.set(src, existing); return existing; }
      if (sources.size >= 4) {
        const oldest = sources.keys().next().value;
        if (oldest !== undefined) { sources.get(oldest)?.input.dispose(); sources.delete(oldest); }
      }
      const input = new Input({ source: new UrlSource(new URL(corsMediaUrl(src), window.location.href), { maxCacheSize: 8 * 1024 * 1024, getRetryDelay: () => null }), formats: ALL_FORMATS });
      try {
        const track = await input.getPrimaryAudioTrack();
        if (!track) throw new Error("Audio source has no audio track");
        const duration = clips.some((item) => item.src === src && item.loop) ? await track.computeDuration() : 0;
        signal?.throwIfAborted();
        const source = { input, sink: new AudioBufferSink(track), duration };
        sources.set(src, source);
        return source;
      } catch (error) { input.dispose(); throw error; }
    };
    return {
      dispose,
      async render(start, end) {
        signal?.throwIfAborted();
        if (disposed || !(end > start)) throw new Error("Invalid audio window");
        const duration = end - start;
        const context = new OfflineAudioContext(2, Math.max(1, Math.round(duration * sampleRate)), sampleRate);
        for (const [clip, previous] of previousPitch) {
          if (previous.end < start - 1e-6) previousPitch.delete(clip);
        }
        for (const clip of clips) {
          if (!audioWindowForClip(clip, config.fps, start, end)) continue;
          const source = await openSource(clip.src);
          const ranges = audioWindowsForClip(clip, config.fps, start, end, source.duration);
          if (!ranges.length) continue;
          const gain = context.createGain();
          const curve = new Float32Array(GAIN_POINTS);
          const gainStart = Math.max(start, clip.from / config.fps);
          const gainEnd = Math.min(end, (clip.from + clip.duration) / config.fps);
          const gainDuration = gainEnd - gainStart;
          for (let i = 0; i < curve.length; i++) {
            curve[i] = audioGainAtFrame(clip, (gainStart + gainDuration * i / (curve.length - 1)) * config.fps);
          }
          gain.gain.setValueCurveAtTime(curve, gainStart - start, gainDuration);
          gain.connect(context.destination);
          if (clip.preservePitch && clip.playbackRate !== 1) {
            // Preserve a full warm-up and tail even at clip boundaries; the
            // unavailable part remains silence in the bounded input context.
            const expandedStart = gainStart - 0.5;
            const expandedEnd = gainEnd + 0.5;
            const inputDuration = (expandedEnd - expandedStart) * clip.playbackRate;
            const inputContext = new OfflineAudioContext(2, Math.max(1, Math.round(inputDuration * sampleRate)), sampleRate);
            const expandedRanges = audioWindowsForClip(clip, config.fps, expandedStart, expandedEnd, source.duration);
            for (const range of expandedRanges) for await (const decoded of source.sink.buffers(range.sourceStart, range.sourceEnd)) {
              signal?.throwIfAborted();
              const sourceStart = Math.max(range.sourceStart, decoded.timestamp);
              const sourceEnd = Math.min(range.sourceEnd, decoded.timestamp + decoded.duration);
              if (sourceEnd <= sourceStart) continue;
              const node = inputContext.createBufferSource();
              node.buffer = decoded.buffer;
              node.connect(inputContext.destination);
              node.start((range.timelineStart - expandedStart) * clip.playbackRate + sourceStart - range.sourceStart, sourceStart - decoded.timestamp, sourceEnd - sourceStart);
            }
            const input = await inputContext.startRendering();
            signal?.throwIfAborted();
            const pitched = await renderPitchPreserved(input, clip.playbackRate, signal);
            const node = context.createBufferSource();
            node.buffer = pitched;
            const previous = previousPitch.get(clip);
            const crossfade = previous && Math.abs(previous.end - gainStart) < 1e-6
              ? Math.min(0.1, gainDuration, previous.expandedEnd - gainStart)
              : 0;
            const currentOffset = gainStart - expandedStart;
            let shift = 0;
            if (previous && crossfade > 0) {
              const startAt = gainStart - start;
              const previousOffset = previous.end - previous.expandedStart + previous.shift;
              if (typeof previous.buffer.getChannelData === "function" && typeof pitched.getChannelData === "function") {
                const proposed = alignPitchWindow(previous.buffer.getChannelData(0), pitched.getChannelData(0), previousOffset, currentOffset, pitched.sampleRate);
                shift = Math.max(-currentOffset, Math.min(pitched.duration - currentOffset - gainDuration, proposed));
              }
              const incoming = context.createGain();
              incoming.gain.setValueAtTime(0, startAt);
              incoming.gain.linearRampToValueAtTime(1, startAt + crossfade);
              incoming.connect(gain);
              node.connect(incoming);
              const outgoing = context.createGain();
              outgoing.gain.setValueAtTime(1, startAt);
              outgoing.gain.linearRampToValueAtTime(0, startAt + crossfade);
              outgoing.connect(gain);
              const tail = context.createBufferSource();
              tail.buffer = previous.buffer;
              tail.connect(outgoing);
              tail.start(startAt, previousOffset, crossfade);
            } else {
              node.connect(gain);
            }
            node.start(gainStart - start, currentOffset + shift, gainDuration);
            previousPitch.set(clip, { buffer: pitched, expandedStart, expandedEnd, end: gainEnd, shift });
            continue;
          }
          for (const range of ranges) for await (const decoded of source.sink.buffers(range.sourceStart, range.sourceEnd)) {
            signal?.throwIfAborted();
            const sourceStart = Math.max(range.sourceStart, decoded.timestamp);
            const sourceEnd = Math.min(range.sourceEnd, decoded.timestamp + decoded.duration);
            if (sourceEnd <= sourceStart) continue;
            const node = context.createBufferSource();
            node.buffer = decoded.buffer;
            node.playbackRate.value = clip.playbackRate;
            node.connect(gain);
            node.start(range.timelineStart - start + (sourceStart - range.sourceStart) / clip.playbackRate, sourceStart - decoded.timestamp, sourceEnd - sourceStart);
          }
        }
        const result = await context.startRendering();
        signal?.throwIfAborted();
        return result;
      },
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
