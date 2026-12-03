/** Match the overlapping waveforms within three milliseconds without shifting the timeline. */
export function alignPitchWindow(previous: Float32Array, current: Float32Array, previousOffset: number, currentOffset: number, sampleRate: number): number {
  const previousStart = Math.round(previousOffset * sampleRate);
  const currentStart = Math.round(currentOffset * sampleRate);
  const limit = Math.round(sampleRate * 0.003);
  const length = Math.min(Math.round(sampleRate * 0.05), previous.length - previousStart, current.length - currentStart - limit);
  if (length <= 0) return 0;
  let bestScore = -Infinity;
  let bestShift = 0;
  for (let shift = -limit; shift <= limit; shift++) {
    if (currentStart + shift < 0) continue;
    let product = 0; let a2 = 0; let b2 = 0;
    for (let i = 0; i < length; i += 4) {
      const a = previous[previousStart + i] ?? 0;
      const b = current[currentStart + shift + i] ?? 0;
      product += a * b; a2 += a * a; b2 += b * b;
    }
    if (a2 < 1e-9 || b2 < 1e-9) continue;
    const score = product / Math.sqrt(a2 * b2);
    if (score > bestScore + 1e-5 || (Math.abs(score - bestScore) <= 1e-5 && Math.abs(shift) < Math.abs(bestShift))) {
      bestScore = score; bestShift = shift;
    }
  }
  return bestShift / sampleRate;
}
