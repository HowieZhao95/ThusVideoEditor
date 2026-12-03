import type { Stabilization, VideoElement } from "../types";
import { openClipSource } from "./clip-media-source";
import { sourceForClip } from "./speed-curve";

type Sample = { t: number; x: number; y: number; segment: number };
const cap = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, value));
const median = (items: number[]) =>
  items.sort((a, b) => a - b)[Math.floor(items.length / 2)];
/** Translation estimated from textured patches distributed over the image. Reject independently moving outliers. */
export function measureTranslation(
  prev: Uint8Array,
  current: Uint8Array,
  width: number,
  height: number
) {
  const radius = Math.max(
    3,
    Math.min(10, Math.round(Math.min(width, height) * 0.12))
  );
  const margin = radius + 4,
    dx: number[] = [],
    dy: number[] = [];
  for (
    let y = margin;
    y < height - margin;
    y += Math.max(6, Math.floor((height - 2 * margin) / 5))
  ) {
    for (
      let x = margin;
      x < width - margin;
      x += Math.max(6, Math.floor((width - 2 * margin) / 8))
    ) {
      let min = 255,
        max = 0;
      for (let j = -3; j <= 3; j += 2)
        for (let i = -3; i <= 3; i += 2) {
          const v = prev[(y + j) * width + x + i];
          min = Math.min(min, v);
          max = Math.max(max, v);
        }
      if (max - min < 24) continue;
      const error = (u: number, v: number) => {
        let sad = 0;
        for (let j = -3; j <= 3; j += 2) {
          const old = (y + j) * width + x,
            next = (y + j + v) * width + x + u;
          for (let i = -3; i <= 3; i += 2)
            sad += Math.abs(prev[old + i] - current[next + i]);
        }
        return sad;
      };
      let best = Infinity,
        ox = 0,
        oy = 0;
      for (let v = -radius; v <= radius; v++)
        for (let u = -radius; u <= radius; u++) {
          const cost = error(u, v);
          if (
            cost < best ||
            (cost === best && u * u + v * v < ox * ox + oy * oy)
          ) {
            best = cost;
            ox = u;
            oy = v;
          }
        }
      if (best > 16 * Math.max(9, (max - min) * 0.3)) continue;
      const refine = (left: number, right: number) => {
        const curvature = left + right - 2 * best;
        return curvature > 0
          ? cap((left - right) / (2 * curvature), -0.5, 0.5)
          : 0;
      };
      dx.push(
        ox +
          (Math.abs(ox) < radius
            ? refine(error(ox - 1, oy), error(ox + 1, oy))
            : 0)
      );
      dy.push(
        oy +
          (Math.abs(oy) < radius
            ? refine(error(ox, oy - 1), error(ox, oy + 1))
            : 0)
      );
    }
  }
  if (dx.length < 4) return null;
  const mx = median([...dx]),
    my = median([...dy]);
  let sx = 0,
    sy = 0,
    agree = 0;
  for (let i = 0; i < dx.length; i++)
    if (Math.hypot(dx[i] - mx, dy[i] - my) < 1.5) {
      sx += dx[i];
      sy += dy[i];
      agree++;
    }
  return agree >= Math.max(4, dx.length * 0.38)
    ? { x: sx / (agree * width), y: sy / (agree * height) }
    : null;
}

/** Locally linear camera path smoothing keeps intentional constant-speed pans, including at either edge. */
function correction(
  samples: Sample[],
  index: number,
  fps: number
): [number, number, number] {
  const current = samples[index],
    radius = Math.ceil(fps * 0.34);
  let weights = 0,
    st = 0,
    stt = 0,
    sx = 0,
    sy = 0,
    stx = 0,
    sty = 0;
  for (
    let i = Math.max(0, index - radius);
    i <= Math.min(samples.length - 1, index + radius);
    i++
  ) {
    const point = samples[i];
    if (point.segment !== current.segment) continue;
    const dt = point.t - current.t,
      w = Math.exp(-0.5 * (dt / 0.14) ** 2);
    weights += w;
    st += w * dt;
    stt += w * dt * dt;
    sx += w * point.x;
    sy += w * point.y;
    stx += w * dt * point.x;
    sty += w * dt * point.y;
  }
  const det = weights * stt - st * st;
  const smooth = (s: number, ts: number) =>
    det > 1e-10 ? (s * stt - ts * st) / det : s / weights;
  const round = (n: number) => Math.round(cap(n, -0.22, 0.22) * 1e6) / 1e6;
  return [
    current.t,
    round(current.x - smooth(sx, stx)),
    round(current.y - smooth(sy, sty)),
  ];
}

export async function analyzeStabilization(
  clip: VideoElement,
  fps: number,
  signal: AbortSignal,
  onProgress?: (p: number) => void
): Promise<Stabilization> {
  const original = sourceForClip(clip, fps);
  const source = await openClipSource(original.src, signal);
  try {
    const { CanvasSink } = await import("mediabunny");
    const track = await source.input.getPrimaryVideoTrack();
    if (!track) throw new Error("VIDEO_NO_PICTURE");
    const sw = await track.getDisplayWidth(),
      sh = await track.getDisplayHeight();
    const ratio = Math.min(1, 144 / Math.max(sw, sh));
    const w = Math.max(1, Math.round(sw * ratio)),
      h = Math.max(1, Math.round(sh * ratio));
    const sink = new CanvasSink(track, {
      width: w,
      height: h,
      fit: "fill",
      poolSize: 1,
    });
    const raster = document.createElement("canvas");
    raster.width = w;
    raster.height = h;
    const ctx = raster.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("VIDEO_FRAME_UNAVAILABLE");
    const mediaEnd = await track.computeDuration(),
      start = original.loop ? 0 : original.startSeconds,
      end = original.loop ? mediaEnd : Math.min(original.endSeconds, mediaEnd);
    const count = Math.ceil((end - start) * fps),
      samples: Sample[] = [];
    if (count < 3) throw new Error("VIDEO_STABILIZATION_NO_DETAIL");
    function* timestamps() {
      for (let i = 0; i < count; i++) yield start + i / fps + 1e-8;
    }
    let prev = new Uint8Array(w * h),
      current = new Uint8Array(w * h),
      segment = 0,
      x = 0,
      y = 0,
      reliable = 0,
      index = 0,
      lastYield = performance.now();
    for await (const frame of sink.canvasesAtTimestamps(timestamps())) {
      signal.throwIfAborted();
      if (!frame) throw new Error("VIDEO_FRAME_UNAVAILABLE");
      ctx.drawImage(frame.canvas, 0, 0);
      const bytes = ctx.getImageData(0, 0, w, h).data;
      for (let i = 0; i < current.length; i++)
        current[i] =
          (77 * bytes[4 * i] +
            150 * bytes[4 * i + 1] +
            29 * bytes[4 * i + 2]) >>>
          8;
      if (index > 0) {
        const vector = measureTranslation(prev, current, w, h);
        if (vector) {
          x += vector.x;
          y += vector.y;
          reliable++;
        } else {
          segment++;
          x = 0;
          y = 0;
        }
      }
      samples.push({ t: start + index / fps, x, y, segment });
      [prev, current] = [current, prev];
      index++;
      if (performance.now() - lastYield > 16) {
        onProgress?.(index / count);
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        lastYield = performance.now();
      }
    }
    if (reliable < Math.max(2, (count - 1) * 0.25))
      throw new Error("VIDEO_STABILIZATION_NO_DETAIL");
    const path = samples.map((_, i) => correction(samples, i, fps));
    let margin = 0;
    for (const p of path)
      margin = Math.max(margin, Math.abs(p[1]), Math.abs(p[2]));
    signal.throwIfAborted();
    onProgress?.(1);
    return {
      strength: 1,
      margin,
      path,
      ...(original.loop && { periodSeconds: mediaEnd }),
    };
  } finally {
    source.close();
  }
}
