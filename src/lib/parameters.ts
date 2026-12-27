export interface Bounds {
  min: number;
  max: number;
  step: number;
  fps?: number;
}

/** Range, exact entry and the document all use the native unit (integer frames for time). */
export function parameterText(value: number, fps?: number, decimals?: number) {
  if (fps) return (value / fps).toFixed(fps > 100 ? 3 : 2);
  return decimals === undefined ? String(+value.toFixed(5)) : value.toFixed(decimals);
}

export function readParameter(text: string, bounds: Bounds, unit = ""): number | null {
  let raw = text.normalize("NFKC").trim().replace("−", "-").replace(",", ".");
  if (unit && raw.toLowerCase().endsWith(unit.toLowerCase())) raw = raw.slice(0, -unit.length).trim();
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(raw)) return null;
  const { min, max, step, fps } = bounds;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < Number(parameterText(min, fps)) || n > Number(parameterText(max, fps))) return null;
  const quantized = min + Math.round((n * (fps ?? 1) - min) / step) * step;
  return Math.max(min, Math.min(max, +quantized.toFixed(6)));
}
