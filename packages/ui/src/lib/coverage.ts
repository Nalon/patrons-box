/** Producer-facing labels for stored-match recording coverage. Free of runtime imports for `node --test`. */

export type CoverageReason = 'late-start' | 'gaps' | 'ended-early';

export type MatchCoverage = {
  partial: boolean;
  reasons: CoverageReason[];
  recordedFromClock: number | null;
  recordedToClock: number | null;
  gapCount: number;
};

/** Short reason chips / tooltip fragments for a partial recording. */
export function coverageReasonLabels(
  coverage: Pick<MatchCoverage, 'reasons' | 'gapCount'> | null | undefined,
): string[] {
  if (!coverage?.reasons?.length) return [];
  const labels: string[] = [];
  for (const reason of coverage.reasons) {
    if (reason === 'late-start') labels.push('Joined late');
    else if (reason === 'ended-early') labels.push('Ended early');
    else if (reason === 'gaps') {
      const count = Math.max(1, coverage.gapCount || 1);
      labels.push(count === 1 ? '1 gap' : `${count} gaps`);
    }
  }
  return labels;
}

/** Tooltip / sentence for why a recording is partial. */
export function coverageReasonText(
  coverage: Pick<MatchCoverage, 'reasons' | 'gapCount'> | null | undefined,
): string {
  return coverageReasonLabels(coverage).join(' · ');
}
