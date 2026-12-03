import type { AudioBufferSink } from "mediabunny";
import type { RetimeSource } from "../types";
import { curveArea, curveRate, sourceAtTime } from "./speed-curve";
import { renderPitchPreserved } from "./pitch-preserve";

const hz = 48000;
/** Decode only the source interval needed by this output window. Real presentation timestamps preserve gaps. */
async function sourceAudio(
  sink: AudioBufferSink,
  start: number,
  end: number,
  loopDuration: number | undefined,
  signal: AbortSignal
) {
  const context = new OfflineAudioContext(
    2,
    Math.max(1, Math.ceil((end - start) * hz)),
    hz
  );
  let cursor = start;
  while (cursor < end - 1e-9) {
    const mediaStart = loopDuration ? cursor % loopDuration : cursor;
    const span = loopDuration
      ? Math.min(end - cursor, loopDuration - mediaStart)
      : end - cursor;
    if (span <= 1e-9) break;
    for await (const item of sink.buffers(mediaStart, mediaStart + span)) {
      signal.throwIfAborted();
      const from = Math.max(mediaStart, item.timestamp),
        to = Math.min(mediaStart + span, item.timestamp + item.duration);
      if (to <= from) continue;
      const node = context.createBufferSource();
      node.buffer = item.buffer;
      node.connect(context.destination);
      node.start(
        cursor - start + from - mediaStart,
        from - item.timestamp,
        to - from
      );
    }
    cursor += span;
  }
  const buffer = await context.startRendering();
  signal.throwIfAborted();
  return buffer;
}

export async function retimeAudioWindow(
  sink: AudioBufferSink,
  recipe: RetimeSource,
  startSample: number,
  endSample: number,
  preservePitch: boolean,
  loopDuration: number | undefined,
  signal: AbortSignal
) {
  const start = startSample / hz,
    end = endSample / hz;
  const padding = preservePitch ? 0.2 : 0;
  const begin = Math.max(0, start - padding),
    finish = Math.min(recipe.outputSeconds, end + padding);
  const a = sourceAtTime(recipe, begin),
    b = sourceAtTime(recipe, finish);
  const pcm = await sourceAudio(
    sink,
    Math.min(a, b),
    Math.max(a, b),
    loopDuration,
    signal
  );
  if (recipe.reverse)
    for (let ch = 0; ch < pcm.numberOfChannels; ch++)
      pcm.getChannelData(ch).reverse();
  const factor =
    (recipe.endSeconds - recipe.startSeconds) /
    (recipe.outputSeconds * curveArea(recipe.points));
  const speed = (seconds: number) =>
    factor * curveRate(recipe.points, seconds / recipe.outputSeconds);
  const frames = Math.max(1, Math.round((finish - begin) * hz));
  let processed: AudioBuffer;
  if (
    preservePitch &&
    recipe.points.some((p) => Math.abs(p.rate * factor - 1) > 1e-5)
  ) {
    const changes: { output: number; input: number; rate: number }[] = [];
    for (let step = 0; begin + step * 0.05 < finish; step++) {
      const output = step * 0.05,
        t = begin + output;
      changes.push({
        output,
        input: Math.abs(sourceAtTime(recipe, t) - a),
        rate: speed(t),
      });
    }
    processed = await renderPitchPreserved(pcm, 1, signal, { frames, changes });
  } else {
    const context = new OfflineAudioContext(2, frames, hz),
      node = context.createBufferSource();
    node.buffer = pcm;
    node.playbackRate.setValueAtTime(speed(begin), 0);
    for (const key of recipe.points) {
      const t = key.position * recipe.outputSeconds;
      if (t > begin && t < finish)
        node.playbackRate.linearRampToValueAtTime(key.rate * factor, t - begin);
    }
    node.playbackRate.linearRampToValueAtTime(speed(finish), finish - begin);
    node.connect(context.destination);
    node.start();
    processed = await context.startRendering();
  }
  signal.throwIfAborted();
  const count = endSample - startSample;
  if (padding === 0 && processed.length === count) return processed;
  const out = new AudioBuffer({
    numberOfChannels: 2,
    length: count,
    sampleRate: hz,
  });
  const offset = Math.round((start - begin) * hz);
  for (let ch = 0; ch < 2; ch++)
    out
      .getChannelData(ch)
      .set(processed.getChannelData(ch).subarray(offset, offset + count));
  return out;
}
