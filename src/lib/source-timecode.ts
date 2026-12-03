/** A 30 fps frame can start at 67 ms in WebM even when the editing time is 2/30. */
export function sourceTimecode(seconds: number, ticksPerSecond: number) {
  if (
    !Number.isFinite(seconds) ||
    !Number.isFinite(ticksPerSecond) ||
    ticksPerSecond <= 0
  )
    return seconds;
  return Math.round(seconds * ticksPerSecond) / ticksPerSecond;
}
