import { describe, expect, it, vi } from "vitest";
import { applyColorGrade, gradePixels, hasColorGrade } from "../src/lib/color-grade";
import { needsEffectCanvas, withTransitionEffect } from "../src/lib/clip-effects";
import {
  ColorGradeSchema, DEFAULT_COLOR_GRADE, ImageElementSchema, VideoElementSchema,
  VideoStudioConfigSchema, type ColorGrade,
} from "../src/types";

const source = { id: "main", name: "Main", src: "media/source", from: 0, duration: 60 };
function sample(grade: Partial<ColorGrade>, rgb = [128, 128, 128]) {
  const pixels = new Uint8ClampedArray([...rgb, 255]);
  gradePixels(pixels, ColorGradeSchema.parse(grade));
  return Array.from(pixels.slice(0, 3));
}

describe("clip color grade", () => {
  it("keeps legacy clips native and accepts partial grades on images and video", () => {
    for (const type of ["video", "image"]) {
      const schema = type === "video" ? VideoElementSchema : ImageElementSchema;
      const clip = schema.parse({ ...source, type });
      expect(clip).not.toHaveProperty("colorGrade");
      expect(needsEffectCanvas(clip)).toBe(false);
      expect(needsEffectCanvas({ ...clip, colorGrade: DEFAULT_COLOR_GRADE })).toBe(false);
      const graded = schema.parse({ ...clip, colorGrade: { exposure: 0.75 } });
      expect(graded.colorGrade).toEqual({ ...DEFAULT_COLOR_GRADE, exposure: 0.75 });
      expect(needsEffectCanvas(graded)).toBe(true);
      const saved = JSON.stringify({ elements: [graded] });
      expect(VideoStudioConfigSchema.parse(JSON.parse(saved)).elements).toEqual([graded]);
    }
  });

  it("accepts the endpoints of all seven controls and rejects invalid numbers", () => {
    expect(ColorGradeSchema.parse({})).toEqual(DEFAULT_COLOR_GRADE);
    for (const field of Object.keys(DEFAULT_COLOR_GRADE)) {
      const bound = field === "exposure" ? 3 : 100;
      for (const n of [bound, -bound]) {
        const grade = ColorGradeSchema.parse({ [field]: n });
        expect(hasColorGrade(grade)).toBe(true);
      }
      for (const n of [bound + 0.01, -bound - 0.01, Infinity, NaN])
        expect(ColorGradeSchema.safeParse({ [field]: n }).success).toBe(false);
    }
  });

  it("skips pixel reads and writes entirely at neutral", () => {
    const ctx = { getImageData: vi.fn(), putImageData: vi.fn() } as unknown as CanvasRenderingContext2D;
    applyColorGrade(ctx);
    applyColorGrade(ctx, DEFAULT_COLOR_GRADE);
    expect(ctx.getImageData).not.toHaveBeenCalled();
    expect(ctx.putImageData).not.toHaveBeenCalled();
  });

  it("bounds each canvas read and writes the final partial band at the correct row", () => {
    const canvas = { width: 1024, height: 529 };
    const getImageData = vi.fn(() => ({ data: new Uint8ClampedArray([128, 128, 128, 255]) }));
    const putImageData = vi.fn();
    const ctx = { canvas, getImageData, putImageData } as unknown as CanvasRenderingContext2D;
    applyColorGrade(ctx, { ...DEFAULT_COLOR_GRADE, exposure: 1 });
    expect(getImageData.mock.calls).toEqual([
      [0, 0, 1024, 256], [0, 256, 1024, 256], [0, 512, 1024, 17],
    ]);
    expect(putImageData.mock.calls.map(([pixels, x, y]) => [pixels.data[0], x, y])).toEqual([
      [176, 0, 0], [176, 0, 256], [176, 0, 512],
    ]);
  });

  it("applies exposure in linear light with sRGB encoding, preserving black", () => {
    expect(sample({ exposure: 1 })).toEqual([176, 176, 176]);
    expect(sample({ exposure: -1 })).toEqual([92, 92, 92]);
    expect(sample({ exposure: 3 })).toEqual([255, 255, 255]);
    expect(sample({ exposure: 3 }, [0, 0, 0])).toEqual([0, 0, 0]);
  });

  it("preserves the original half-byte rounding at negative exposure", () => {
    // These red values both map to 0.5 before the original luma adjustment.
    expect(sample({ exposure: -1 }, [1, 6, 0])).toEqual([1, 3, 0]);
    expect(sample({ exposure: -1 }, [1, 0, 0])).toEqual([0, 0, 0]);
  });

  it("matches the original RGBA bytes for white balance and combined grades", () => {
    const source = [120, 90, 75, 156, 20, 90, 223, 0, 129, 255, 12, 255, 4, 36, 252, 1];
    const adjusted = (grade: Partial<ColorGrade>) => {
      const data = new Uint8ClampedArray(source);
      gradePixels(data, ColorGradeSchema.parse(grade));
      return Array.from(data);
    };
    expect(adjusted({ exposure: 0.45, temperature: 29, tint: -18 })).toEqual([
      142, 105, 80, 156, 20, 90, 223, 0, 152, 255, 13, 255, 6, 43, 255, 1,
    ]);
    expect(adjusted({
      exposure: 0.4, temperature: 32, saturation: 17, tint: -10, contrast: 14, shadows: 12, highlights: -18,
    })).toEqual([145, 99, 71, 156, 20, 90, 223, 0, 142, 255, 0, 255, 0, 37, 255, 1]);
  });

  it("maps saturation to Rec.709 luma and preserves neutral colors", () => {
    expect(sample({ saturation: -100 }, [255, 0, 0])).toEqual([54, 54, 54]);
    expect(sample({ saturation: 100 })).toEqual([128, 128, 128]);
    expect(sample({ saturation: 50 }, [160, 108, 85])[0]).toBeGreaterThan(160);
  });

  it("keeps warm/cool and magenta/green adjustments independent", () => {
    for (const sign of [1, -1]) {
      const [red, , blue] = sample({ temperature: 60 * sign });
      expect((red - blue) * sign).toBeGreaterThan(0);
      const [r, g, b] = sample({ tint: 60 * sign });
      expect(r).toEqual(b);
      expect((r - g) * sign).toBeGreaterThan(0);
    }
  });

  it("isolates shadow and highlight adjustments and changes contrast around mid-gray", () => {
    const dark = [60, 60, 60], light = [195, 195, 195];
    expect(sample({ shadows: 60 }, light)).toEqual(light);
    expect(sample({ highlights: -60 }, dark)).toEqual(dark);
    expect(sample({ shadows: 60 }, dark)[0]).toBeGreaterThan(60);
    expect(sample({ highlights: -60 }, light)[0]).toBeLessThan(195);
    expect(sample({ contrast: 60 }, dark)[0]).toBeLessThan(60);
    expect(sample({ contrast: 60 }, light)[0]).toBeGreaterThan(195);
    expect(sample({ contrast: -60 }, dark)[0]).toBeGreaterThan(60);
  });

  it("preserves alpha and hidden RGB during combined edits", () => {
    const pixels = new Uint8ClampedArray([12, 45, 98, 0, 60, 90, 140, 129, 60, 90, 140, 255]);
    gradePixels(pixels, { ...DEFAULT_COLOR_GRADE, exposure: 0.55, tint: 27, contrast: 15 });
    expect(Array.from(pixels.slice(0, 4))).toEqual([12, 45, 98, 0]);
    expect(pixels[7]).toBe(129);
    expect(pixels[11]).toBe(255);
    expect(pixels.slice(4, 7)).toEqual(pixels.slice(8, 11));
    expect(pixels[8]).not.toEqual(60);
  });

  it("retains a grade and local effects when a transition is added without mutating the clip", () => {
    const clip = ImageElementSchema.parse({
      ...source, type: "image", colorGrade: { temperature: 10 },
      effects: [{ type: "mosaic", amount: 0.55 }],
    });
    const projected = withTransitionEffect(clip, { type: "chromatic", amount: 0.8 });
    expect(projected.colorGrade).toBe(clip.colorGrade);
    expect(projected.effects?.map((e) => e.type)).toEqual(["mosaic", "chromatic"]);
    expect(clip.effects).toHaveLength(1);
  });
});
