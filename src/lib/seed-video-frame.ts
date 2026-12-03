/**
 * seed-video-frame — pure builder for the single render frame that bounds a
 * video canvas.
 *
 * A "video" kind canvas always has exactly one tldraw frame shape; it defines
 * the render boundary and its aspect ratio drives the export resolution
 * (useVideoStudioConfigFromFrame reads frame.props.w/h → VideoStudioConfig width/height).
 *
 * This builder returns a partial-shape descriptor suitable for
 * `editor.createShape(seedVideoFrame())`. It is intentionally tldraw-free so it
 * can be unit-tested without an editor instance.
 */

/** Default render frame height (px). Width is derived from the aspect ratio. */
export const VIDEO_FRAME_DEFAULT_HEIGHT = 1080;

/** Default aspect ratio for a freshly created video canvas (1920×1080). */
export const VIDEO_FRAME_DEFAULT_ASPECT = "16:9";

export interface VideoFrameSeed {
  type: "frame";
  x: number;
  y: number;
  props: { w: number; h: number; name: string };
  meta: { aspectRatio: string };
}

export interface SeedVideoFrameOptions {
  /** Frame label. Defaults to "Video". */
  name?: string;
  /** Frame height in px. Width is derived as h * 16 / 9. Defaults to 1080. */
  height?: number;
  /** Page-space x. Defaults to 0. */
  x?: number;
  /** Page-space y. Defaults to 0. */
  y?: number;
}

/**
 * Build the seed render frame for a video canvas.
 * Width is always derived from height via the 16:9 ratio so the frame is
 * aspect-ratio-locked from creation (see CustomFrameShapeUtil.isAspectRatioLocked).
 */
export function seedVideoFrame(opts: SeedVideoFrameOptions = {}): VideoFrameSeed {
  const h = opts.height ?? VIDEO_FRAME_DEFAULT_HEIGHT;
  const w = (h * 16) / 9;
  return {
    type: "frame",
    x: opts.x ?? 0,
    y: opts.y ?? 0,
    props: { w, h, name: opts.name ?? "Video" },
    meta: { aspectRatio: VIDEO_FRAME_DEFAULT_ASPECT },
  };
}
