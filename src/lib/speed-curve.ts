import type {
  AudioTrack,
  RetimeSource,
  SpeedCurve,
  VideoElement,
} from "../types";

export type TimedMediaClip = VideoElement | AudioTrack;
const clamp = (value: number, min = 0, max = 1) =>
  Math.max(min, Math.min(max, value));
export function curveRate(points: SpeedCurve, position: number) {
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1],
      b = points[i];
    if (position <= b.position)
      return (
        a.rate +
        (b.rate - a.rate) *
          clamp((position - a.position) / (b.position - a.position))
      );
  }
  return points[points.length - 1].rate;
}
/** Integral of the piecewise linear speed envelope in normalized output time. */
export function curveArea(points: SpeedCurve, position = 1) {
  let total = 0;
  const end = clamp(position);
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1],
      b = points[i],
      full = b.position - a.position;
    const width = Math.min(full, end - a.position);
    if (width <= 0) break;
    total += width * (a.rate + (0.5 * (b.rate - a.rate) * width) / full);
  }
  return total;
}
export function sourceAtTime(recipe: RetimeSource, seconds: number) {
  const fraction =
    curveArea(recipe.points, seconds / recipe.outputSeconds) /
    curveArea(recipe.points);
  const advance = (recipe.endSeconds - recipe.startSeconds) * fraction;
  return recipe.reverse
    ? recipe.endSeconds - advance
    : recipe.startSeconds + advance;
}
export function timeAtSource(recipe: RetimeSource, source: number) {
  const span = recipe.endSeconds - recipe.startSeconds;
  const fraction =
    (recipe.reverse
      ? recipe.endSeconds - source
      : source - recipe.startSeconds) / span;
  const area = curveArea(recipe.points);
  if (fraction < 0)
    return (recipe.outputSeconds * fraction * area) / recipe.points[0].rate;
  if (fraction > 1)
    return (
      recipe.outputSeconds *
      (1 +
        ((fraction - 1) * area) / recipe.points[recipe.points.length - 1].rate)
    );
  const target = fraction * area;
  let accumulated = 0;
  for (let i = 1; i < recipe.points.length; i++) {
    const a = recipe.points[i - 1],
      b = recipe.points[i],
      width = b.position - a.position;
    const segment = (width * (a.rate + b.rate)) / 2;
    if (target <= accumulated + segment) {
      const remaining = Math.max(0, target - accumulated);
      const slope = (b.rate - a.rate) / width;
      const x =
        (2 * remaining) /
        (a.rate +
          Math.sqrt(Math.max(0, a.rate * a.rate + 2 * slope * remaining)));
      return (a.position + x) * recipe.outputSeconds;
    }
    accumulated += segment;
  }
  return recipe.outputSeconds;
}
export function sourceForClip(clip: TimedMediaClip, fps: number): RetimeSource {
  const start = clip.trimStart / fps,
    end = start + (clip.duration * clip.playbackRate) / fps;
  const previous = clip.retimeSource;
  if (!previous)
    return {
      src: clip.src,
      startSeconds: start,
      endSeconds: end,
      points: [
        { position: 0, rate: clip.playbackRate },
        { position: 1, rate: clip.playbackRate },
      ],
      reverse: false,
      outputSeconds: clip.duration / fps,
      loop: clip.loop ?? false,
    };
  const u = clamp(start / previous.outputSeconds),
    v = clamp(end / previous.outputSeconds);
  const a = sourceAtTime(previous, start),
    b = sourceAtTime(previous, end);
  const scale =
    ((previous.endSeconds - previous.startSeconds) /
      (curveArea(previous.points) * previous.outputSeconds)) *
    clip.playbackRate;
  const points = [
    { position: 0, rate: curveRate(previous.points, u) },
    ...previous.points
      .filter((p) => p.position > u && p.position < v)
      .map((p) => ({ position: (p.position - u) / (v - u), rate: p.rate })),
    { position: 1, rate: curveRate(previous.points, v) },
  ].map((p) => ({ ...p, rate: clamp(p.rate * scale, 0.25, 4) }));
  return {
    ...previous,
    startSeconds: Math.min(a, b),
    endSeconds: Math.max(a, b),
    outputSeconds: clip.duration / fps,
    points,
  };
}
export function setSpeedCurve(
  source: RetimeSource,
  points: SpeedCurve,
  reverse: boolean,
  fps: number
): RetimeSource {
  const duration =
    (source.endSeconds - source.startSeconds) / curveArea(points);
  return {
    ...source,
    points,
    reverse,
    outputSeconds: Math.max(1, Math.round(duration * fps)) / fps,
  };
}
export function videoSampleTime(
  recipe: RetimeSource,
  frame: number,
  fps: number
) {
  const seconds = sourceAtTime(recipe, frame / fps);
  return clamp(
    seconds - (recipe.reverse ? 1e-7 : 0),
    recipe.startSeconds,
    Math.max(recipe.startSeconds, recipe.endSeconds - 1e-7)
  );
}
