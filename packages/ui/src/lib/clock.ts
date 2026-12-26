export function clockText(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds)) return '--:--';
  const value = Math.floor(Math.abs(seconds));
  return `${seconds < 0 ? '−' : ''}${Math.floor(value / 60)}:${String(value % 60).padStart(2, '0')}`;
}

/**
 * Recorded coverage range for the Matches CLOCK column.
 * When `recordedFromClock` is set: `12:04–34:18`, or `from 12:04` if `recordedToClock` is null.
 */
export function recordedClockRange(
  from: number | null | undefined,
  to: number | null | undefined,
): string {
  if (from == null || !Number.isFinite(from)) return '';
  const start = clockText(from);
  if (to == null || !Number.isFinite(to)) return `from ${start}`;
  return `${start}–${clockText(to)}`;
}
