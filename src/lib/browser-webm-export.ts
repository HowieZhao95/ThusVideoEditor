export type WebMVideoCodec = "vp9" | "vp8" | "av1";

const REFERENCE_WIDTH = 1920;
const REFERENCE_HEIGHT = 1080;
const REFERENCE_FPS = 30;
const REFERENCE_BITRATE = 8_000_000;
const MIN_VIDEO_BITRATE = 2_500_000;
const MAX_VIDEO_BITRATE = 24_000_000;

export function getFrameTiming(
  frame: number,
  fps: number
): { timestamp: number; duration: number } {
  if (!Number.isFinite(frame) || frame < 0) {
    throw new TypeError("frame must be a non-negative number");
  }
  if (!Number.isFinite(fps) || fps <= 0) {
    throw new TypeError("fps must be a positive number");
  }

  const duration = 1 / fps;
  return {
    timestamp: frame / fps,
    duration,
  };
}

export async function chooseSupportedVideoCodec(
  canEncode: (codec: WebMVideoCodec) => Promise<boolean>
): Promise<WebMVideoCodec | null> {
  for (const codec of ["vp9", "vp8", "av1"] as const) {
    if (await canEncode(codec)) {
      return codec;
    }
  }
  return null;
}

export function getVideoBitrate({
  width,
  height,
  fps,
}: {
  width: number;
  height: number;
  fps: number;
}): number {
  const pixelsPerSecond = width * height * fps;
  const fullHd30PixelsPerSecond =
    REFERENCE_WIDTH * REFERENCE_HEIGHT * REFERENCE_FPS;
  const scaled = Math.round(
    (pixelsPerSecond / fullHd30PixelsPerSecond) * REFERENCE_BITRATE
  );

  return Math.min(MAX_VIDEO_BITRATE, Math.max(MIN_VIDEO_BITRATE, scaled));
}
