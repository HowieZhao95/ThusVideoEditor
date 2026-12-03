import type { SourceCrop } from "../types";

type Size = { width: number; height: number };
type Rect = Size & { x: number; y: number };
/** A single source-pixel mapping shared by DOM preview and canvas output. */
export function sourceCropGeometry(
  source: Size,
  dest: Size,
  crop: SourceCrop,
  fit: "cover" | "contain" | "fill"
) {
  const cropRect: Rect = {
    x: crop.x * source.width,
    y: crop.y * source.height,
    width: crop.width * source.width,
    height: crop.height * source.height,
  };
  const xRatio = dest.width / cropRect.width;
  const yRatio = dest.height / cropRect.height;
  const sx =
    fit === "fill"
      ? xRatio
      : fit === "cover"
        ? Math.max(xRatio, yRatio)
        : Math.min(xRatio, yRatio);
  const sy = fit === "fill" ? yRatio : sx;
  const scaledW = cropRect.width * sx;
  const scaledH = cropRect.height * sy;
  const width = Math.min(dest.width, scaledW);
  const height = Math.min(dest.height, scaledH);
  const left = (dest.width - width) / 2;
  const top = (dest.height - height) / 2;
  const extraX = Math.max(0, scaledW - width) / 2;
  const extraY = Math.max(0, scaledH - height) / 2;
  return {
    viewport: { x: left, y: top, width, height },
    media: {
      x: -cropRect.x * sx - extraX,
      y: -cropRect.y * sy - extraY,
      width: source.width * sx,
      height: source.height * sy,
    },
    source: {
      x: cropRect.x + extraX / sx,
      y: cropRect.y + extraY / sy,
      width: width / sx,
      height: height / sy,
    },
  };
}
