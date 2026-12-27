/**
 * Video resolution / aspect-ratio presets for the editor's Global properties.
 *
 * Resolution is the SHORT edge (1K=1080, 2K=1440, 4K=2160); the aspect ratio
 * picks which side is long. So 16:9@2K = 2560×1440, 9:16@2K = 1440×2560, etc.
 * Dimensions are forced even (H.264 requires even width/height).
 */

export const VIDEO_RESOLUTIONS = ["1K", "2K", "4K"] as const;
export type VideoResolution = (typeof VIDEO_RESOLUTIONS)[number];

export const VIDEO_ASPECT_RATIOS = ["16:9", "9:16", "1:1", "4:3", "2.3:1"] as const;
export type VideoAspectRatio = (typeof VIDEO_ASPECT_RATIOS)[number];

export const VIDEO_FPS_OPTIONS = [24, 30, 60] as const;
export const DEFAULT_VIDEO_FPS = 24;
export const DEFAULT_VIDEO_RESOLUTION: VideoResolution = "1K";
export const DEFAULT_VIDEO_ASPECT_RATIO: VideoAspectRatio = "16:9";

/** Short edge (px) per resolution tier. */
const RESOLUTION_SHORT_EDGE: Record<VideoResolution, number> = {
  "1K": 1080,
  "2K": 1440,
  "4K": 2160,
};

/** width / height value per aspect ratio. */
const ASPECT_RATIO_VALUE: Record<VideoAspectRatio, number> = {
  "16:9": 16 / 9,
  "9:16": 9 / 16,
  "1:1": 1,
  "4:3": 4 / 3,
  "2.3:1": 2.3,
};

const toEven = (n: number): number => {
  const r = Math.round(n);
  return r % 2 === 0 ? r : r + 1;
};

/** Compute pixel dimensions from a resolution tier + aspect ratio (short-edge convention). */
export function computeVideoDimensions(
  resolution: VideoResolution,
  aspect: VideoAspectRatio
): { width: number; height: number } {
  const short = RESOLUTION_SHORT_EDGE[resolution];
  return dimensionsForAspect(short,short,aspect);
}

/** Best-match resolution tier from a pixel size (by short edge). */
export function deriveVideoResolution(width: number, height: number): VideoResolution {
  const short = Math.min(width, height);
  let best: VideoResolution = "1K";
  let bestDelta = Number.POSITIVE_INFINITY;
  for (const res of VIDEO_RESOLUTIONS) {
    const delta = Math.abs(RESOLUTION_SHORT_EDGE[res] - short);
    if (delta < bestDelta) {
      bestDelta = delta;
      best = res;
    }
  }
  return best;
}

/** Best-match aspect ratio from a pixel size. */
export function deriveVideoAspectRatio(width: number, height: number): VideoAspectRatio {
  if (!(width > 0 && height > 0)) return DEFAULT_VIDEO_ASPECT_RATIO;
  const ratio = width / height;
  let best: VideoAspectRatio = DEFAULT_VIDEO_ASPECT_RATIO;
  let bestDelta = Number.POSITIVE_INFINITY;
  for (const ar of VIDEO_ASPECT_RATIOS) {
    const delta = Math.abs(ASPECT_RATIO_VALUE[ar] - ratio);
    if (delta < bestDelta) {
      bestDelta = delta;
      best = ar;
    }
  }
  return best;
}

/** Switching aspect ratio must preserve non-preset sizes, including 720p projects. */
export function dimensionsForAspect(width: number, height: number, aspect: VideoAspectRatio) {
  const short = Math.min(width, height);
  const ratio = ASPECT_RATIO_VALUE[aspect];
  return ratio >= 1 ? { width: toEven(short * ratio), height: toEven(short) }
    : { width: toEven(short), height: toEven(short / ratio) };
}
