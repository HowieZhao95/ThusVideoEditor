import type { EchoImage } from "./echo-frames";
import {
  DEFAULT_EFFECT_REGION,
  type ClipEffect,
  type ImageElement,
  type VideoElement,
} from "../types";
import { sourceCropGeometry } from "./source-crop-geometry";
import { applyColorGrade, hasColorGrade } from "./color-grade";

export type EffectClip = ImageElement | VideoElement;
export function needsEffectCanvas(clip: EffectClip) {
  return !!clip.effects?.length || hasColorGrade(clip.colorGrade);
}

export function withTransitionEffect<T extends EffectClip>(
  clip: T,
  effect?: ClipEffect
): T {
  return effect
    ? { ...clip, effects: [...(clip.effects ?? []), effect] }
    : clip;
}
type Surface = { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D };
type Size = { width: number; height: number };
type Rect = Size & { x: number; y: number };
const full = { x: 0, y: 0, width: 1, height: 1 };
const buffers = new WeakMap<
  CanvasRenderingContext2D,
  {
    front: Surface;
    back: Surface;
    small: Surface;
    graded?: Surface;
    still?: { clip: ImageElement; image: HTMLImageElement; src: string };
  }
>();

function surface(readPixels = false): Surface {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: readPixels });
  if (!ctx) throw new Error("Video effects require a 2D canvas");
  return { canvas, ctx };
}

function prepare(buffer: Surface, width: number, height: number) {
  if (buffer.canvas.width !== width) buffer.canvas.width = width;
  if (buffer.canvas.height !== height) buffer.canvas.height = height;
  buffer.ctx.clearRect(0, 0, width, height);
  return buffer.ctx;
}

function noise(seed: number) {
  let n = Math.imul(seed ^ 0x9e3779b9, 0x21f0aaad);
  n = Math.imul(n ^ (n >>> 15), 0x735a2d97);
  return ((n ^ (n >>> 15)) >>> 0) / 4294967296;
}

function filmGrain(
  ctx: CanvasRenderingContext2D,
  scratch: Surface,
  amount: number,
  time: number
) {
  const w = ctx.canvas.width,
    h = ctx.canvas.height;
  const size = 64;
  const tile = prepare(scratch, size, size);
  const pixels = tile.createImageData(size, size);
  const sample = Math.floor(time * 18);
  for (let pixel = 0; pixel < size * size; pixel++) {
    const tone = Math.round(noise(pixel + sample * size * size) * 255);
    const offset = pixel * 4;
    pixels.data[offset] =
      pixels.data[offset + 1] =
      pixels.data[offset + 2] =
        tone;
    pixels.data[offset + 3] = 255;
  }
  tile.putImageData(pixels, 0, 0);
  const pattern = ctx.createPattern(scratch.canvas, "repeat");
  if (pattern) {
    ctx.globalAlpha = amount * 0.75;
    ctx.globalCompositeOperation = "soft-light";
    ctx.fillStyle = pattern;
    ctx.fillRect(0, 0, w, h);
  }
  ctx.globalCompositeOperation = "source-atop";
  ctx.globalAlpha = amount * 0.35;
  ctx.fillStyle = "#f6eed9";
  const x = noise(Math.floor(sample / 4)) * w;
  ctx.fillRect(x, (noise(sample + 1) * h) / 3, Math.max(1, w / 1000), h * 0.72);
}

function atmosphere(
  ctx: CanvasRenderingContext2D,
  effect: ClipEffect,
  time: number
) {
  const w = ctx.canvas.width,
    h = ctx.canvas.height;
  const short = Math.min(w, h);
  const count =
    effect.type === "smoke" ? 11 : Math.round(24 + 100 * effect.amount);
  ctx.globalAlpha = effect.amount;
  for (let i = 0; i < count; i++) {
    const depth = 0.2 + noise(i + 71) * 0.8;
    const wind = effect.type === "rain" ? -0.09 : 0.024;
    const x = ((((noise(i + 193) + time * wind * depth + 10) % 1) + 1) % 1) * w;
    const fall =
      effect.type === "rain" ? 0.8 : effect.type === "snow" ? 0.12 : -0.055;
    const y = ((((noise(i + 717) + time * depth * fall) % 1) + 1) % 1) * h;
    if (effect.type === "rain") {
      ctx.strokeStyle = `rgba(194,222,244,${0.2 + depth * 0.55})`;
      ctx.lineWidth = Math.max(0.65, short * 0.002 * depth);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x - w * 0.006 * depth, y + h * 0.065 * depth);
      ctx.stroke();
    } else if (effect.type === "smoke") {
      const radius = short * (0.22 + depth * 0.3);
      const glow = ctx.createRadialGradient(x, y, 0, x, y, radius);
      glow.addColorStop(0, "rgba(215,216,222,.24)");
      glow.addColorStop(1, "rgba(200,203,213,0)");
      ctx.fillStyle = glow;
      ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
    } else {
      ctx.fillStyle =
        effect.type === "snow"
          ? `rgba(248,251,255,${0.35 + depth * 0.6})`
          : `rgba(255,220,155,${0.4 + 0.35 * Math.sin(time * 3 + i)})`;
      ctx.beginPath();
      ctx.arc(
        x + Math.sin(time + i) * short * 0.014,
        y,
        Math.max(0.65, short * 0.006 * depth),
        0,
        Math.PI * 2
      );
      ctx.fill();
    }
  }
}

function processEffect(
  input: HTMLCanvasElement,
  output: Surface,
  small: Surface,
  effect: ClipEffect,
  time: number
) {
  const w = input.width,
    h = input.height,
    short = Math.min(w, h);
  const ctx = prepare(output, w, h);
  const amount = effect.amount;
  ctx.save();
  try {
    if (effect.type === "shake") {
      const pad = 0.035 * amount;
      ctx.drawImage(
        input,
        w * pad * (Math.sin(time * 47) - 1),
        h * pad * (Math.sin(time * 63 + 1) - 1),
        w * (1 + 2 * pad),
        h * (1 + 2 * pad)
      );
      return;
    }
    if (effect.type === "motionBlur") {
      const samples = 11,
        distance = short * amount * 0.1;
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = 1 / samples;
      for (let i = 0; i < samples; i++)
        ctx.drawImage(input, (i / (samples - 1) - 0.5) * distance, 0);
      return;
    }
    ctx.drawImage(input, 0, 0);
    if (effect.type === "mosaic" || effect.type === "regionBlur") {
      const region = effect.region ?? DEFAULT_EFFECT_REGION;
      const x = Math.round(region.x * w),
        y = Math.round(region.y * h);
      const width = Math.max(1, Math.min(w - x, Math.round(region.width * w)));
      const height = Math.max(
        1,
        Math.min(h - y, Math.round(region.height * h))
      );
      if (effect.type === "mosaic") {
        const cell = Math.max(2, short * amount * 0.085);
        const sw = Math.max(1, Math.round(width / cell)),
          sh = Math.max(1, Math.round(height / cell));
        prepare(small, sw, sh).drawImage(
          input,
          x,
          y,
          width,
          height,
          0,
          0,
          sw,
          sh
        );
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(small.canvas, 0, 0, sw, sh, x, y, width, height);
        return;
      }
      ctx.beginPath();
      ctx.rect(x, y, width, height);
      ctx.clip();
    }
    switch (effect.type) {
      case "blur":
      case "regionBlur":
        ctx.filter = `blur(${Math.max(0.5, short * 0.045 * amount)}px)`;
        ctx.drawImage(input, 0, 0);
        break;
      case "glow":
        ctx.globalCompositeOperation = "screen";
        ctx.globalAlpha = amount;
        ctx.filter = `contrast(190%) brightness(90%) blur(${short * 0.035}px)`;
        ctx.drawImage(input, 0, 0);
        break;
      case "film":
        filmGrain(ctx, small, amount, time);
        break;
      case "crt": {
        ctx.fillStyle = `rgba(10,18,14,${amount * 0.5})`;
        const gap = Math.max(3, Math.round(h / 140));
        for (let y = 0; y < h; y += gap)
          ctx.fillRect(0, y, w, Math.max(1, gap / 3));
        const band = (time * h * 0.32) % h;
        ctx.fillStyle = `rgba(135,175,145,${amount * 0.13})`;
        ctx.fillRect(0, band, w, h * 0.09);
        break;
      }
      case "chromatic": {
        ctx.clearRect(0, 0, w, h);
        const channel = small.ctx;
        const offset = Math.max(1, Math.round(short * 0.012 * amount));
        ctx.globalCompositeOperation = "lighter";
        for (const [index, color] of [
          "#ff0000",
          "#00ff00",
          "#0000ff",
        ].entries()) {
          prepare(small, w, h);
          channel.save();
          channel.drawImage(input, 0, 0);
          channel.globalCompositeOperation = "multiply";
          channel.fillStyle = color;
          channel.fillRect(0, 0, w, h);
          channel.globalCompositeOperation = "destination-in";
          channel.drawImage(input, 0, 0);
          channel.restore();
          ctx.drawImage(small.canvas, (index - 1) * offset, 0);
        }
        break;
      }
      case "rain":
      case "snow":
      case "smoke":
      case "particles":
        atmosphere(ctx, effect, time);
        break;
    }
  } finally {
    ctx.restore();
  }
}

/** Apply effects inside the fitted clip once. The ordinary native media path never allocates these buffers. */
export function drawClipEffects(
  ctx: CanvasRenderingContext2D,
  media: CanvasImageSource,
  size: Size,
  el: EffectClip,
  dest: Rect,
  time: number,
  echoes: readonly EchoImage[] | (() => Iterable<EchoImage>) = []
) {
  let pool = buffers.get(ctx);
  if (!pool) {
    pool = { front: surface(), back: surface(), small: surface() };
    buffers.set(ctx, pool);
  }
  const matrix = ctx.getTransform();
  const density = Math.min(
    Math.hypot(matrix.a, matrix.b),
    ctx.canvas.width / dest.width,
    ctx.canvas.height / dest.height
  );
  const width = Math.max(1, Math.round(dest.width * density)),
    height = Math.max(1, Math.round(dest.height * density));
  let { front, back } = pool;
  const graded = hasColorGrade(el.colorGrade);
  if (graded) {
    front = pool.graded ??= surface(true);
    const cached = pool.still;
    if (
      cached?.clip === el && cached.image === media && cached.src === media.currentSrc &&
      front.canvas.width === width && front.canvas.height === height
    ) {
      ctx.drawImage(front.canvas, dest.x, dest.y, dest.width, dest.height);
      return;
    }
    pool.still = undefined;
  }
  const source = prepare(front, width, height);
  const map = sourceCropGeometry(
    size,
    { width, height },
    el.sourceCrop ?? full,
    el.objectFit
  );
  const rect = map.source,
    view = map.viewport;
  source.drawImage(
    media,
    rect.x,
    rect.y,
    rect.width,
    rect.height,
    view.x,
    view.y,
    view.width,
    view.height
  );
  const effects = el.effects ?? [];
  const echo = effects.find((effect) => effect.type === "echo");
  if (echo && echo.amount > 0) {
    source.save();
    for (const ghost of typeof echoes === "function" ? echoes() : echoes) {
      const { source: area, viewport } = sourceCropGeometry(
        ghost,
        { width, height },
        el.sourceCrop ?? full,
        el.objectFit
      );
      source.globalAlpha = echo.amount * ghost.weight;
      source.drawImage(
        ghost.image,
        area.x,
        area.y,
        area.width,
        area.height,
        viewport.x,
        viewport.y,
        viewport.width,
        viewport.height
      );
    }
    source.restore();
  }
  // Grade the fitted source (including any echoes) before creative and transition effects.
  if (graded) {
    applyColorGrade(source, el.colorGrade);
    // Reuse the graded plate during still holds. Animated GIFs supply individual bitmaps.
    if (el.type === "image" && !effects.length && media instanceof HTMLImageElement)
      pool.still = { clip: el, image: media, src: media.currentSrc };
  }
  for (const effect of effects) {
    if (effect.amount <= 0 || effect.type === "echo") continue;
    processEffect(front.canvas, back, pool.small, effect, time);
    [front, back] = [back, front];
  }
  // A local privacy edit must leave every original pixel outside its regions intact.
  // Drawing the entire resampled scratch plate can change those pixels on GPU-backed canvases.
  if (
    !graded && effects.every(
      (effect) =>
        effect.amount === 0 ||
        effect.type === "mosaic" ||
        effect.type === "regionBlur"
    )
  ) {
    const geometry = sourceCropGeometry(
      size,
      dest,
      el.sourceCrop ?? full,
      el.objectFit
    );
    const { source: src, viewport } = geometry;
    const bounds = (region: Rect) =>
      ctx.rect(
        dest.x + region.x * dest.width,
        dest.y + region.y * dest.height,
        region.width * dest.width,
        region.height * dest.height
      );
    ctx.save();
    for (const effect of effects) {
      if (effect.amount === 0) continue;
      ctx.beginPath();
      ctx.rect(dest.x, dest.y, dest.width, dest.height);
      bounds(effect.region ?? DEFAULT_EFFECT_REGION);
      ctx.clip("evenodd");
    }
    ctx.drawImage(
      media,
      src.x,
      src.y,
      src.width,
      src.height,
      dest.x + viewport.x,
      dest.y + viewport.y,
      viewport.width,
      viewport.height
    );
    ctx.restore();
    ctx.save();
    ctx.beginPath();
    for (const effect of effects)
      if (effect.amount > 0) bounds(effect.region ?? DEFAULT_EFFECT_REGION);
    ctx.clip();
    ctx.drawImage(front.canvas, dest.x, dest.y, dest.width, dest.height);
    ctx.restore();
  } else ctx.drawImage(front.canvas, dest.x, dest.y, dest.width, dest.height);
}
