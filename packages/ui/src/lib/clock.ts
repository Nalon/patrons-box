export function clockText(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds)) return '--:--';
  const value = Math.floor(Math.abs(seconds));
  return `${seconds < 0 ? '−' : ''}${Math.floor(value / 60)}:${String(value % 60).padStart(2, '0')}`;
}
