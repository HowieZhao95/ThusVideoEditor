import type { VideoElement } from "../types";
import { sourceAtTime } from "./speed-curve";

/** Reframe inside the existing layer. Independent layer motion, user crop and track order remain editable. */
export function stabilizedClip(
  clip: VideoElement,
  frame: number,
  fps: number
): VideoElement {
  const analysis = clip.stabilization;
  if (!analysis || !analysis.strength || !analysis.margin) return clip;
  const playback =
    (clip.trimStart + (frame - clip.from) * clip.playbackRate) / fps;
  const source = clip.retimeSource
    ? sourceAtTime(clip.retimeSource, playback)
    : playback;
  const time = analysis.periodSeconds
    ? source % analysis.periodSeconds
    : source;
  const path = analysis.path;
  let lo = 0,
    hi = path.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (path[mid][0] < time) lo = mid + 1;
    else hi = mid;
  }
  const b = path[lo],
    a = path[Math.max(0, lo - 1)];
  const p =
    a[0] === b[0] ? 0 : Math.max(0, Math.min(1, (time - a[0]) / (b[0] - a[0])));
  const margin = analysis.margin * analysis.strength,
    window = 1 - 2 * margin;
  const offset = (axis: 1 | 2) =>
    margin +
    Math.max(
      -margin,
      Math.min(margin, (a[axis] + (b[axis] - a[axis]) * p) * analysis.strength)
    );
  const crop = clip.sourceCrop ?? { x: 0, y: 0, width: 1, height: 1 };
  return {
    ...clip,
    sourceCrop: {
      x: offset(1) + crop.x * window,
      y: offset(2) + crop.y * window,
      width: crop.width * window,
      height: crop.height * window,
    },
  };
}
