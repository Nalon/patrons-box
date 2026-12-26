import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { getJson, post } from '@/api/client';
import type {
  CatalogModule,
  ImportQueueItem,
  LastAutoPurge,
  ManagerModule,
  ModulesCatalog,
  NativeSize,
  ReplaceProgress,
  SessionInfo,
  SessionSync,
  Snapshot,
} from '@/api/types';
import { sourcePath } from '@/lib/urls';

type ConnectionState = 'connecting' | 'live' | 'offline';

export type ModuleIssue = { id: string; message: string };

type Toast = { id: number; message: string; error?: boolean };

type LiveState = {
  connection: ConnectionState;
  snapshot: Snapshot | null;
  clock: SessionSync | null;
  modules: CatalogModule[];
  managerRows: ManagerModule[];
  matchCount: number;
  moduleCount: number;
  /** Modules that failed to load, and Logic modules reporting errors in the active match. */
  moduleIssues: ModuleIssue[];
  importQueue: ImportQueueItem[];
  /** Latest `replace-progress` per match folder (broadcast → full replay). */
  replaceProgress: Record<string, ReplaceProgress>;
  sourceSizes: Record<string, NativeSize>;
  toasts: Toast[];
  notify: (message: string, error?: boolean) => void;
  dismissToast: (id: number) => void;
  clearReplaceProgress: (folder: string) => void;
  refreshModules: () => Promise<void>;
  command: <T = unknown>(action: string, body?: unknown) => Promise<T>;
  /** `command` for buttons: errors are already shown as a toast, so it answers whether it worked instead of throwing. */
  run: (action: string, body?: unknown, done?: string) => Promise<boolean>;
  sourceSizeFor: (route: string) => NativeSize;
};

const DEFAULT_SIZE: NativeSize = { width: 1920, height: 1080 };

function issuesFrom(catalog: ModulesCatalog): ModuleIssue[] {
  return [
    ...(catalog.errors ?? []).map(({ id, error }) => ({ id, message: error })),
    ...(catalog.health ?? []).map(({ id, disabled, messages, slow }) => ({
      id,
      message: disabled ? 'Turned off for this match after repeated errors' : messages?.at(-1) ?? `Slow to process this match (${slow ?? 0} times)`,
    })),
  ];
}

const LiveContext = createContext<LiveState | null>(null);

function sizesFromModules(modules: CatalogModule[]): Record<string, NativeSize> {
  const out: Record<string, NativeSize> = {};
  for (const mod of modules) {
    for (const source of mod.sources ?? []) {
      const [width, height] = source.size ?? [1920, 1080];
      out[sourcePath(mod.id, source.id)] = {
        width: width > 0 ? width : 1920,
        height: height > 0 ? height : 1080,
      };
    }
  }
  return out;
}

function mergeSourceSizes(
  fromSnapshot: Record<string, NativeSize> | undefined,
  fromModules: Record<string, NativeSize>,
): Record<string, NativeSize> {
  return { ...fromModules, ...(fromSnapshot ?? {}) };
}

export function LiveStoreProvider({ children }: { children: ReactNode }) {
  const [connection, setConnection] = useState<ConnectionState>('connecting');
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [clock, setClock] = useState<SessionSync | null>(null);
  const [modules, setModules] = useState<CatalogModule[]>([]);
  const [managerRows, setManagerRows] = useState<ManagerModule[]>([]);
  const [moduleIssues, setModuleIssues] = useState<ModuleIssue[]>([]);
  const [replaceProgress, setReplaceProgress] = useState<Record<string, ReplaceProgress>>({});
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastId = useRef(0);
  const backoff = useRef(500);
  const wsRef = useRef<WebSocket | null>(null);
  const closed = useRef(false);

  const notify = useCallback((message: string, error = false) => {
    const id = ++toastId.current;
    setToasts((prev) => [...prev, { id, message, error }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, error ? 7000 : 3200);
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const clearReplaceProgress = useCallback((folder: string) => {
    setReplaceProgress((prev) => {
      if (!(folder in prev)) return prev;
      const next = { ...prev };
      delete next[folder];
      return next;
    });
  }, []);

  const refreshModules = useCallback(async () => {
    const [catalog, manager] = await Promise.all([
      getJson<ModulesCatalog>('/api/modules'),
      getJson<{ modules: ManagerModule[] }>('/api/module-manager/list'),
    ]);
    setModules(catalog.modules ?? []);
    setManagerRows(manager.modules ?? []);
    setModuleIssues(issuesFrom(catalog));
  }, []);

  const command = useCallback(async <T = unknown,>(action: string, body: unknown = {}) => {
    try {
      return await post<T>(action, body);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Request failed';
      notify(message, true);
      throw error;
    }
  }, [notify]);

  const run = useCallback(async (action: string, body: unknown = {}, done?: string) => {
    try {
      await command(action, body);
      if (done) notify(done);
      return true;
    } catch {
      return false;
    }
  }, [command, notify]);

  useEffect(() => {
    closed.current = false;

    async function bootstrap() {
      try {
        const [state] = await Promise.all([
          getJson<Snapshot>('/api/state'),
          refreshModules().catch(() => undefined),
        ]);
        setSnapshot(state);
        setClock(state.session?.sync ?? null);
        setConnection('live');
      } catch {
        setConnection('offline');
      }
    }

    void bootstrap();

    function connect() {
      if (closed.current) return;
      const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
      const socket = new WebSocket(`${proto}://${window.location.host}/ws?role=control`);
      wsRef.current = socket;
      setConnection('connecting');

      socket.addEventListener('open', () => {
        backoff.current = 500;
        setConnection('live');
      });

      socket.addEventListener('message', (event) => {
        let frame: { type?: string; data?: unknown };
        try {
          frame = JSON.parse(String(event.data));
        } catch {
          return;
        }
        const { type, data } = frame;
        if (type === 'hello') {
          setSnapshot(data as Snapshot);
          setClock((data as Snapshot).session?.sync ?? null);
        } else if (type === 'clock') {
          setClock(data as SessionSync);
        } else if (type === 'status') {
          // The frame is the whole session (`Session.info()`), not just its `status` field.
          setSnapshot((prev) => (prev ? { ...prev, session: data as SessionInfo } : prev));
        } else if (type === 'matches') {
          const payload = data as Snapshot['history'];
          setSnapshot((prev) => (prev ? {
            ...prev,
            history: {
              matches: payload.matches ?? [],
              live: payload.live ?? null,
              overlay: payload.overlay ?? null,
              importQueue: payload.importQueue ?? prev.history.importQueue,
            },
            importQueue: payload.importQueue ?? prev.importQueue,
          } : prev));
        } else if (type === 'roster') {
          setSnapshot((prev) => (prev ? { ...prev, roster: data as Snapshot['roster'] } : prev));
        } else if (type === 'observer') {
          setSnapshot((prev) => (prev ? { ...prev, observer: data as Snapshot['observer'] } : prev));
        } else if (type === 'fetch') {
          setSnapshot((prev) => (prev ? { ...prev, fetching: data as Snapshot['fetching'] } : prev));
        } else if (type === 'import-queue') {
          const queue = data as ImportQueueItem[];
          setSnapshot((prev) => (prev ? {
            ...prev,
            importQueue: queue,
            history: { ...prev.history, importQueue: queue },
          } : prev));
        } else if (type === 'auto-purge') {
          setSnapshot((prev) => (prev ? { ...prev, lastAutoPurge: data as LastAutoPurge } : prev));
        } else if (type === 'replace-progress') {
          const progress = data as ReplaceProgress;
          if (progress?.folder) {
            setReplaceProgress((prev) => ({ ...prev, [progress.folder]: progress }));
          }
        }
      });

      socket.addEventListener('close', () => {
        setConnection('offline');
        if (closed.current) return;
        const delay = backoff.current;
        backoff.current = Math.min(5000, backoff.current * 2);
        window.setTimeout(connect, delay);
      });

      socket.addEventListener('error', () => {
        socket.close();
      });
    }

    connect();

    const poll = window.setInterval(() => {
      void refreshModules().catch(() => undefined);
    }, 1500);

    return () => {
      closed.current = true;
      window.clearInterval(poll);
      wsRef.current?.close();
    };
  }, [refreshModules]);

  const sourceSizes = useMemo(
    () => mergeSourceSizes(snapshot?.sourceSizes, sizesFromModules(modules)),
    [snapshot?.sourceSizes, modules],
  );

  const sourceSizeFor = useCallback((route: string) => sourceSizes[route] ?? DEFAULT_SIZE, [sourceSizes]);

  const matchCount = snapshot?.history?.matches?.length ?? 0;
  const moduleCount = managerRows.length || modules.length;
  const importQueue = snapshot?.importQueue ?? snapshot?.history?.importQueue ?? [];

  const value = useMemo<LiveState>(() => ({
    connection,
    snapshot,
    clock,
    modules,
    managerRows,
    matchCount,
    moduleCount,
    moduleIssues,
    importQueue,
    replaceProgress,
    sourceSizes,
    toasts,
    notify,
    dismissToast,
    clearReplaceProgress,
    refreshModules,
    command,
    run,
    sourceSizeFor,
  }), [
    connection, snapshot, clock, modules, managerRows, matchCount, moduleCount, moduleIssues,
    importQueue, replaceProgress, sourceSizes, toasts, notify, dismissToast, clearReplaceProgress,
    refreshModules, command, run, sourceSizeFor,
  ]);

  return <LiveContext.Provider value={value}>{children}</LiveContext.Provider>;
}

export function useLive(): LiveState {
  const ctx = useContext(LiveContext);
  if (!ctx) throw new Error('useLive requires LiveStoreProvider');
  return ctx;
}
