import type { VideoElement } from "../types";
import { fft } from "./audio-fft";
import { isolatedClipMixer } from "./clip-loudness";
const step = 0.02;
export async function cameraEnvelope(
  clip: VideoElement,
  fps: number,
  signal: AbortSignal
) {
  const mixer = await isolatedClipMixer(clip, fps, signal),
    values: number[] = [];
  let power = 0,
    transient = 0,
    count = 0,
    previous = 0,
    lastEnergy = 0;
  try {
    const duration = clip.duration / fps;
    for (let start = 0; start < duration; start += 2) {
      signal.throwIfAborted();
      const pcm = await mixer.render(start, Math.min(start + 2, duration));
      const l = pcm.getChannelData(0),
        r = pcm.getChannelData(1),
        window = Math.round(step * pcm.sampleRate);
      for (let i = 0; i < l.length; i++) {
        const magnitude = Math.max(Math.abs(l[i]), Math.abs(r[i]));
        power += magnitude * magnitude;
        transient += Math.abs(magnitude - previous);
        previous = magnitude;
        if (++count === window) {
          const e = Math.log1p(
            100 * (Math.sqrt(power / count) + transient / count)
          );
          values.push(e + 1.7 * Math.max(0, e - lastEnergy));
          lastEnergy = e;
          power = 0;
          transient = 0;
          count = 0;
        }
      }
    }
  } finally {
    mixer.dispose();
  }
  signal.throwIfAborted();
  return Float64Array.from(values);
}
function moments(data: Float64Array) {
  const sum = new Float64Array(data.length + 1),
    sq = new Float64Array(data.length + 1);
  for (let i = 0; i < data.length; i++) {
    sum[i + 1] = sum[i] + data[i];
    sq[i + 1] = sq[i] + data[i] * data[i];
  }
  return (start: number, n: number) => {
    const s = sum[start + n] - sum[start];
    return { sum: s, variance: sq[start + n] - sq[start] - (s * s) / n };
  };
}
/** Positive offset means this camera began recording later than the master. */
export function cameraOffset(reference: Float64Array, camera: Float64Array) {
  const min = Math.min(reference.length, camera.length),
    overlap = Math.max(Math.min(60, min), Math.ceil(0.28 * min));
  if (min < 25) return null;
  let size = 2;
  while (size < reference.length + camera.length) size *= 2;
  const a = new Float64Array(size),
    ai = new Float64Array(size),
    b = new Float64Array(size),
    bi = new Float64Array(size);
  a.set(reference);
  b.set(camera);
  fft(a, ai);
  fft(b, bi);
  for (let i = 0; i < size; i++) {
    const real = a[i] * b[i] + ai[i] * bi[i];
    ai[i] = ai[i] * b[i] - a[i] * bi[i];
    a[i] = real;
  }
  fft(a, ai, true);
  const statsA = moments(reference),
    statsB = moments(camera),
    scores: number[] = [];
  const first = overlap - camera.length,
    last = reference.length - overlap;
  let best = -Infinity,
    lag = 0;
  for (let k = first; k <= last; k++) {
    const ar = Math.max(0, k),
      br = Math.max(0, -k),
      n = Math.min(reference.length - ar, camera.length - br);
    const x = statsA(ar, n),
      y = statsB(br, n),
      den = Math.sqrt(Math.max(0, x.variance * y.variance));
    const score =
      den > 1e-6 ? (a[(k + size) % size] - (x.sum * y.sum) / n) / den : -1;
    scores.push(score);
    if (score > best) {
      best = score;
      lag = k;
    }
  }
  let second = -1;
  for (let i = 0; i < scores.length; i++)
    if (Math.abs(i + first - lag) > 6) second = Math.max(second, scores[i]);
  if (best < 0.48 || best - second < 0.055) return null;
  const index = lag - first,
    left = scores[index - 1] ?? best,
    right = scores[index + 1] ?? best,
    curvature = 2 * best - left - right;
  const sub =
    curvature > 1e-8
      ? Math.max(-0.5, Math.min(0.5, (right - left) / (2 * curvature)))
      : 0;
  return { offsetSeconds: (lag + sub) * step, confidence: Math.min(1, best) };
}
