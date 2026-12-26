// Auto-purge settings helpers: days validation and the dry-run preview request.
import type { AutoPurgeSettings, PurgePreview } from '@/api/types';

export const AUTO_PURGE_MIN_DAYS = 1;
export const AUTO_PURGE_MAX_DAYS = 3650;
export const DEFAULT_AUTO_PURGE: AutoPurgeSettings = Object.freeze({ enabled: false, days: 7 });

/** Whole number of days from 1 to 3650, or a short reason the value is invalid. */
export function validateAutoPurgeDays(value: string): { days: number } | { error: string } {
  const trimmed = value.trim();
  if (!trimmed) {
    return { error: `Enter a whole number of days from ${AUTO_PURGE_MIN_DAYS} to ${AUTO_PURGE_MAX_DAYS}.` };
  }
  if (!/^\d+$/.test(trimmed)) {
    return { error: `Days must be a whole number from ${AUTO_PURGE_MIN_DAYS} to ${AUTO_PURGE_MAX_DAYS}.` };
  }
  const days = Number(trimmed);
  if (!Number.isInteger(days) || days < AUTO_PURGE_MIN_DAYS || days > AUTO_PURGE_MAX_DAYS) {
    return { error: `Days must be a whole number from ${AUTO_PURGE_MIN_DAYS} to ${AUTO_PURGE_MAX_DAYS}.` };
  }
  return { days };
}

export function normalizeAutoPurge(value: AutoPurgeSettings | null | undefined): AutoPurgeSettings {
  const enabled = value?.enabled === true;
  const days = Number.isInteger(value?.days)
    && (value?.days as number) >= AUTO_PURGE_MIN_DAYS
    && (value?.days as number) <= AUTO_PURGE_MAX_DAYS
    ? (value as AutoPurgeSettings).days
    : DEFAULT_AUTO_PURGE.days;
  return { enabled, days };
}

/** Plain-English preview of what a save with this day count would delete. */
export function previewSummary(preview: PurgePreview): string {
  const { days, count } = preview;
  if (count === 0) return `No stored matches are older than ${days} days.`;
  if (count === 1) return `1 stored match is older than ${days} days and will be deleted on save.`;
  return `${count} stored matches are older than ${days} days and will be deleted on save.`;
}

export function previewSkippedNote(skippedCount: number): string | null {
  if (skippedCount <= 0) return null;
  const noun = skippedCount === 1 ? 'match is' : 'matches are';
  return `${skippedCount} older ${noun} protected (active, pinned, downloading, queued, importing, or re-extracting) and will be kept.`;
}

export async function fetchPurgePreview(days: number, signal?: AbortSignal): Promise<PurgePreview> {
  const response = await fetch(`/api/matches/purge-preview?days=${encodeURIComponent(String(days))}`, {
    cache: 'no-store',
    signal,
  });
  const result = await response.json().catch(() => ({})) as PurgePreview & { error?: string };
  if (!response.ok) throw new Error(result.error ?? `Request failed (${response.status})`);
  return {
    days: result.days,
    count: result.count,
    folders: Array.isArray(result.folders) ? result.folders : [],
    skippedCount: result.skippedCount ?? 0,
  };
}
