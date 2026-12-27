import type { ColorGrade } from "../types";

/** A reset grade and a clip from an older project both stay on the native media path. */
export function hasColorGrade(grade?: ColorGrade): boolean {
  return !!grade && !!(
    grade.exposure || grade.contrast || grade.saturation || grade.temperature ||
    grade.tint || grade.highlights || grade.shadows
  );
}

// Decode sRGB, apply exposure and white balance in linear light, then re-encode.
// All powers are evaluated once per adjustment, never in the pixel loop.
function channelTable(gain: number) {
  const table = new Float32Array(256);
  for (let i = 0; i < table.length; i++) {
    const s = i / 255;
    const linear = s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    const value = Math.min(1, linear * gain);
    table[i] = 255 * (value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055);
  }
  return table;
}

function smoothstep(x: number) {
  return x <= 0 ? 0 : x * x * (3 - 2 * x);
}

function buildTransform(grade: ColorGrade) {
  const { exposure = 0, temperature = 0, tint = 0, contrast = 0, saturation = 0, shadows = 0, highlights = 0 } = grade;
  // Positive temperature shifts blue towards amber, positive tint green towards magenta.
  // Normalize the gains so white balance does not act like an extra exposure control.
  const redGain = 2 ** ((temperature + tint) * 0.006);
  const blueGain = 2 ** ((tint - temperature) * 0.006);
  const ev = 2 ** exposure / (0.2126 * redGain + 0.7152 + 0.0722 * blueGain);
  const red = channelTable(redGain * ev);
  const green = channelTable(ev);
  const blue = channelTable(blueGain * ev);

  // With only exposure/white balance, each output byte depends on one channel.
  // Keep exact half-byte ties on the full path: even a tiny floating-point
  // offset from the tone curve can change Uint8ClampedArray tie rounding.
  if (!contrast && !saturation && !shadows && !highlights) {
    const half = (value: number) => value % 1 === 0.5;
    if (!red.some(half) && !green.some(half) && !blue.some(half)) {
      return {
        red: new Uint8ClampedArray(red),
        green: new Uint8ClampedArray(green),
        blue: new Uint8ClampedArray(blue),
      };
    }
  }

  // Operate on luma for the tone curve so saturated colors retain their hue.
  // A quarter-code-value table avoids rounding the chroma between adjustments.
  const chroma = (1 + saturation / 100) * Math.min(1, 1 + contrast / 100);
  const offset = new Float32Array(255 * 4 + 1);
  const power = 1 + contrast / 100;
  for (let i = 0; i < offset.length; i++) {
    const x = i / (offset.length - 1);
    const lift = 0.002 * (shadows * smoothstep(1 - 2 * x) + highlights * smoothstep(2 * x - 1));
    const y = Math.max(0, Math.min(1, x + lift));
    const tone = contrast > 0
      ? y ** power / (y ** power + (1 - y) ** power)
      : 0.5 + (y - 0.5) * power;
    offset[i] = 255 * (tone - x * chroma);
  }
  return { red, green, blue, chroma, offset };
}

// Clip edits replace the grade object. Preview and export reuse its tables across frames.
const transforms = new WeakMap<ColorGrade, ReturnType<typeof buildTransform>>();

/** Adjust straight-alpha sRGB pixels in place. Letterboxing and alpha are left intact. */
export function gradePixels(data: Uint8ClampedArray, grade?: ColorGrade) {
  if (!grade || !hasColorGrade(grade)) return;
  let transform = transforms.get(grade);
  if (!transform) {
    transform = buildTransform(grade);
    transforms.set(grade, transform);
  }
  const { red, green, blue, chroma, offset } = transform;
  if (!offset) {
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] === 0) continue;
      data[i] = red[data[i]];
      data[i + 1] = green[data[i + 1]];
      data[i + 2] = blue[data[i + 2]];
    }
    return;
  }
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    const r = red[data[i]];
    const g = green[data[i + 1]];
    const b = blue[data[i + 2]];
    // Luma is in [0, 255]. Round from eighths to quarters using integer
    // arithmetic, equivalent to Math.round(luma * 4) even at half steps.
    const eighths = (8 * (0.2126 * r + 0.7152 * g + 0.0722 * b)) | 0;
    const shift = offset[(eighths + 1) >> 1];
    data[i] = r * chroma + shift;
    data[i + 1] = g * chroma + shift;
    data[i + 2] = b * chroma + shift;
  }
}

/** Grade only the isolated clip surface, never the composited tracks underneath it. */
export function applyColorGrade(ctx: CanvasRenderingContext2D, grade?: ColorGrade) {
  if (!hasColorGrade(grade)) return;
  const { width, height } = ctx.canvas;
  if (!width || !height) return;
  // Bound each temporary RGBA surface to about 1 MiB, even on a 4K frame.
  const rows = Math.max(1, Math.floor((256 * 1024) / width));
  for (let y = 0; y < height; y += rows) {
    const pixels = ctx.getImageData(0, y, width, Math.min(rows, height - y));
    gradePixels(pixels.data, grade);
    ctx.putImageData(pixels, 0, y);
  }
}
