import { useEffect, useMemo, useRef, useState } from 'react';
import { replaceMatchWithReplay } from '@/api/replaceWithReplay';
import type { ImportQueueItem } from '@/api/types';
import { isRunning } from '@/lib/match';
import { useLive } from '@/state/LiveStore';

const STATUS: Record<string, { label: string; tone: string }> = {
  queued: { label: 'Queued', tone: '' },
  downloading: { label: 'Downloading', tone: ' warning' },
  waiting: { label: 'Waiting to read', tone: '' },
  extracting: { label: 'Reading', tone: ' warning' },
  done: { label: 'Ready', tone: ' good' },
  error: { label: 'Failed', tone: ' danger' },
};

const REPLACE_STAGE: Record<string, string> = {
  lookup: 'Looking up replay',
  download: 'Downloading replay',
  ready: 'Download ready',
  waiting: 'Waiting to extract',
  extracting: 'Extracting full match',
  done: 'Ready',
  error: 'Failed',
};

const isReplace = (item: ImportQueueItem) => item.kind === 'replace';
const finished = (item: ImportQueueItem) => item.status === 'done' || item.status === 'error';
/** Only FIFO imports can be removed; replace jobs never join that queue. */
const removable = (item: ImportQueueItem) => !isReplace(item) && (item.status === 'queued' || item.status === 'waiting');
const keyOf = (item: ImportQueueItem) => (
  isReplace(item)
    ? `replace:${item.folder ?? item.matchId}:${item.enqueuedAt ?? 0}`
    : `${item.batchId}:${item.matchId}:${item.enqueuedAt}`
);
const megabytes = (bytes: number) => `${(bytes / 1048576).toFixed(0)} MB`;

type ImportQueue = {
  items: ImportQueueItem[];
  activeCount: number;
  clearFinished: () => void;
};

/** The import queue without dismissed rows. Also announces each import that finishes, on whichever page is open. */
export function useImportQueue(): ImportQueue {
  const { importQueue, notify } = useLive();
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(() => new Set());
  const seen = useRef(new Map<string, string>());

  useEffect(() => {
    for (const item of importQueue) {
      const key = keyOf(item);
      const before = seen.current.get(key);
      seen.current.set(key, item.status);
      if (!before || before === item.status) continue;
      // Replace jobs toast from replace-progress handlers on Matches/Match pages — skip duplicates here.
      if (isReplace(item)) continue;
      if (item.status === 'done') notify(`Match ${item.matchId} is ready`);
      if (item.status === 'error') notify(`Match ${item.matchId} failed: ${item.error ?? 'unknown error'}`, true);
    }
  }, [importQueue, notify]);

  return useMemo(() => ({
    items: importQueue.filter((item) => !dismissed.has(keyOf(item))),
    // Active FIFO imports and active replace jobs (downloading / waiting / extracting).
    activeCount: importQueue.filter((item) => !finished(item)).length,
    clearFinished: () => setDismissed(new Set(importQueue.filter(finished).map(keyOf))),
  }), [importQueue, dismissed]);
}

export function ImportQueueDrawer({ queue, onClose }: { queue: ImportQueue; onClose: () => void }) {
  const { snapshot, run, notify, beginReplaceAttempt, announceReplaceTerminal, clearReplaceProgress } = useLive();
  const fetching = snapshot?.fetching;
  const waiting = queue.items.filter(removable).length;
  const session = snapshot?.session;
  const [retrying, setRetrying] = useState<string | null>(null);
  // Not while an import itself is being read: then the next one simply follows it.
  const holding = !!session && isRunning(session.status?.state)
    && queue.items.some((item) => !isReplace(item) && item.status === 'waiting')
    && !queue.items.some((item) => !isReplace(item) && item.status === 'extracting');

  const progressOf = (item: ImportQueueItem) => {
    if (isReplace(item)) {
      const received = item.received;
      if (received == null || received <= 0) return '';
      const total = item.total;
      return ` · ${megabytes(received)}${total ? ` of ${megabytes(total)}` : ''}`;
    }
    if (item.status !== 'downloading' || fetching?.matchId !== item.matchId || !fetching.received) return '';
    return ` · ${megabytes(fetching.received)}${fetching.total ? ` of ${megabytes(fetching.total)}` : ''}`;
  };

  const retryReplace = async (item: ImportQueueItem) => {
    if (!item.folder) {
      notify('Missing match folder for this replace job', true);
      return;
    }
    const key = keyOf(item);
    setRetrying(key);
    // Allow a fresh failure toast for this attempt; WS and HTTP share announceReplaceTerminal.
    beginReplaceAttempt(item.folder);
    try {
      const result = await replaceMatchWithReplay(item.folder);
      announceReplaceTerminal({ folder: item.folder, matchId: result.matchId, stage: 'done' });
      clearReplaceProgress(item.folder);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Replace failed';
      announceReplaceTerminal({
        folder: item.folder,
        matchId: item.matchId,
        stage: 'error',
        error: message,
      });
      clearReplaceProgress(item.folder);
    } finally {
      setRetrying(null);
    }
  };

  return (
    <>
      <div className="drawer-head">
        <div>
          <h2>Import queue</h2>
          <p className="muted">Finished matches by Match ID or From player, and Get full replay jobs. Each import downloads, then is read to the end before the next.</p>
        </div>
        <div className="actions">
          <button type="button" className="secondary" disabled={!waiting} onClick={() => void run('import-remove', { all: true }, 'Waiting imports removed')}>
            Remove waiting{waiting ? ` (${waiting})` : ''}
          </button>
          <button type="button" className="secondary" disabled={!queue.items.some(finished)} onClick={queue.clearFinished}>Clear completed</button>
          <button type="button" className="text-button" onClick={onClose}>Close</button>
        </div>
      </div>
      {holding ? (
        <p className="notice" role="status">
          Downloads continue, but nothing is read while match {session.id} is {session.kind === 'broadcast' ? 'streaming' : 'playing'}.
          Reading starts when it ends or you clear it.
        </p>
      ) : null}
      <div className="import-queue-list" role="list">
        {queue.items.length === 0 ? <p className="empty-state muted">No imports in progress.</p> : queue.items.map((item) => {
          const replace = isReplace(item);
          const stageLabel = replace
            ? (REPLACE_STAGE[item.stage ?? ''] ?? REPLACE_STAGE[item.status] ?? item.stage ?? item.status)
            : null;
          return (
            <div
              key={keyOf(item)}
              className={`import-queue-item${replace ? ' replace-job' : ''}`}
              role="listitem"
              data-kind={replace ? 'replace' : 'import'}
            >
              <div>
                <strong>{replace ? 'Get full replay' : `Match ${item.matchId}`}</strong>
                <div className="muted">
                  {replace ? (
                    <>
                      Match {item.matchId}
                      {stageLabel ? ` · ${stageLabel}` : ''}
                      {progressOf(item)}
                      {item.status === 'error' && item.error ? ` · ${item.error}` : ''}
                    </>
                  ) : (
                    <>
                      {item.attributionOnly
                        ? 'Attribution only'
                        : item.mode === 'download' ? 'Download only' : item.mode === 'follow' ? 'Follow along' : 'Final stats'}
                      {item.player?.personaName ? ` · ${item.player.personaName}` : ''}
                      {progressOf(item)}
                      {item.error ? ` · ${item.error}` : ''}
                    </>
                  )}
                </div>
              </div>
              <span className="actions">
                {item.status === 'error' ? (
                  replace ? (
                    <button
                      type="button"
                      className="secondary"
                      disabled={retrying === keyOf(item)}
                      onClick={() => void retryReplace(item)}
                    >
                      {retrying === keyOf(item) ? 'Retrying…' : 'Retry'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => void run('finished-match', {
                        match: item.matchId,
                        mode: item.mode,
                        ...(item.player ? { player: item.player } : {}),
                      })}
                    >
                      Retry
                    </button>
                  )
                ) : null}
                {removable(item) ? (
                  <button
                    type="button"
                    className="text-button"
                    aria-label={`Remove match ${item.matchId} from the queue`}
                    onClick={() => void run('import-remove', { items: [{ batchId: item.batchId, matchId: item.matchId }] })}
                  >
                    Remove
                  </button>
                ) : null}
                <span className={`tag${STATUS[item.status]?.tone ?? ''}`}>{STATUS[item.status]?.label ?? item.status}</span>
              </span>
            </div>
          );
        })}
      </div>
    </>
  );
}
