import type { VideoStudioConfig } from "../types";

/** Whether an audible source is expected; export must never silently drop it. */
export function hasAudibleSources(config: VideoStudioConfig): boolean {
  const audible = withMutedTrackVolumes(config);
  return Boolean(
    audible.audioTracks?.some(
      (audio) => audio.src && (audio.volume ?? 1) > 0
    ) ||
      audible.elements.some(
        (element) =>
          element.type === "video" && element.src && (element.volume ?? 1) > 0
      )
  );
}

/** Preview/export audio gate. Track mute never overwrites the saved clip volume. */
export function withMutedTrackVolumes(
  config: VideoStudioConfig
): VideoStudioConfig {
  const muted = new Set(
    config.tracks?.filter((track) => track.muted).map((track) => track.id)
  );
  if (muted.size === 0) {
    return config;
  }
  return {
    ...config,
    elements: config.elements.map((element) =>
      element.type === "video" && muted.has(element.trackId ?? "")
        ? { ...element, volume: 0 }
        : element
    ),
    audioTracks: config.audioTracks?.map((audio) =>
      muted.has(audio.trackId ?? "") ? { ...audio, volume: 0 } : audio
    ),
  };
}

const DECIBEL_AMPLITUDE_FACTOR = 20;

/** Linear amplitude is retained above 1 so the mixer can apply positive dB. */
export function decibelsToGain(db: number): number {
  return db === Number.NEGATIVE_INFINITY
    ? 0
    : 10 ** (db / DECIBEL_AMPLITUDE_FACTOR);
}

export function gainToDecibels(gain: number): number {
  return gain <= 0
    ? Number.NEGATIVE_INFINITY
    : DECIBEL_AMPLITUDE_FACTOR * Math.log10(gain);
}

/** Fade lengths and positions are in timeline frames. Overlapping ramps multiply. */
export function audioGainAtFrame(
  clip: {
    from: number;
    duration: number;
    volume?: number;
    fadeIn?: number;
    fadeOut?: number;
    envelopeOffset?: number;
    envelopeDuration?: number;
  },
  frame: number
): number {
  const relative = frame - clip.from;
  if (relative < 0 || relative > clip.duration) {
    return 0;
  }
  const fadeIn = clip.fadeIn ?? 0;
  const fadeOut = clip.fadeOut ?? 0;
  const envelopeFrame = relative + (clip.envelopeOffset ?? 0);
  const envelopeDuration = clip.envelopeDuration ?? clip.duration;
  const inGain =
    fadeIn > 0 ? Math.max(0, Math.min(1, envelopeFrame / fadeIn)) : 1;
  const outGain =
    fadeOut > 0
      ? Math.max(0, Math.min(1, (envelopeDuration - envelopeFrame) / fadeOut))
      : 1;
  return Math.max(0, (clip.volume ?? 1) * inGain * outGain);
}

export type TimelineAudioClip = {
  src: string;
  from: number;
  duration: number;
  trimStart: number;
  playbackRate: number;
  volume: number;
  fadeIn: number;
  fadeOut: number;
  envelopeOffset?: number;
  envelopeDuration?: number;
  loop?: boolean;
  preservePitch?: boolean;
};

/** Authored audio ranges, after track mute projection, in timeline frames. */
export function listTimelineAudio(
  config: VideoStudioConfig
): TimelineAudioClip[] {
  const audible = withMutedTrackVolumes(config);
  const audio: TimelineAudioClip[] = (audible.audioTracks ?? [])
    .filter((clip) => clip.src && (clip.volume ?? 1) > 0)
    .map((clip) => ({
      src: clip.src,
      from: clip.from,
      duration: clip.duration,
      trimStart: clip.trimStart ?? 0,
      playbackRate: clip.playbackRate ?? 1,
      volume: clip.volume ?? 1,
      fadeIn: clip.fadeIn ?? 0,
      fadeOut: clip.fadeOut ?? 0,
      envelopeOffset: clip.envelopeOffset,
      envelopeDuration: clip.envelopeDuration,
      loop: clip.loop,
      preservePitch: clip.preservePitch,
    }));
  for (const clip of audible.elements) {
    if (clip.type !== "video" || !clip.src || (clip.volume ?? 1) <= 0) {
      continue;
    }
    audio.push({
      src: clip.src,
      from: clip.from,
      duration: clip.duration,
      trimStart: clip.trimStart ?? 0,
      playbackRate: clip.playbackRate ?? 1,
      volume: clip.volume ?? 1,
      fadeIn: 0,
      fadeOut: 0,
      loop: clip.loop,
      preservePitch: clip.preservePitch,
    });
  }
  return audio;
}

/** Media time in seconds; looped clips wrap over the available source. */
export function audioSourceTime(
  clip: {
    from: number;
    trimStart: number;
    playbackRate: number;
    loop?: boolean;
  },
  frame: number,
  fps: number,
  sourceDuration?: number
): number {
  const seconds = Math.max(
    0,
    ((frame - clip.from) * clip.playbackRate + clip.trimStart) / fps
  );
  return clip.loop &&
    sourceDuration &&
    Number.isFinite(sourceDuration) &&
    sourceDuration > 0
    ? seconds % sourceDuration
    : seconds;
}
