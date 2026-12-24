/** What the app says when Following can't work. Free of runtime imports so `node --test` can load it. */

export type ObserverProblem = { short: string; detail: string; action: string };

export const LAUNCH_STEPS = 'In Steam, right-click Deadlock → Properties → General, add -condebug to Launch Options, then restart the game.';

const PROBLEMS: Record<string, ObserverProblem> = {
  'not-found': {
    short: 'Off · Deadlock not found',
    detail: 'Deadlock wasn’t found in Steam’s usual folders on this PC. Choose its console.log or deadlock.exe below. If you don’t have Deadlock on this PC, you can still add matches by ID or connect a stream.',
    action: 'Choose location',
  },
  'path-missing': {
    short: 'Off · location not reachable',
    detail: 'The Deadlock location you chose can’t be reached. Check the drive or the other PC, or choose it again.',
    action: 'Choose location',
  },
  'no-log': {
    short: 'Off · no console.log',
    detail: `Deadlock is here, but there is no console.log. The game only writes it when launched with -condebug. ${LAUNCH_STEPS} Then turn on Following again.`,
    action: 'How to turn on the log',
  },
  unreadable: {
    short: 'Off · can’t read console.log',
    detail: 'console.log is there, but the app can’t open it. Check that you may read the file, or choose another one.',
    action: 'Choose location',
  },
  lost: {
    short: 'Off · lost console.log',
    detail: 'Following was turned off because console.log could no longer be read. Check the drive or the other PC, then turn it on again.',
    action: 'What happened',
  },
  disabled: {
    short: 'Off · log reading disabled',
    detail: 'The app was started with --no-log, so Following can’t read console.log. Start it without that option.',
    action: 'Why it is off',
  },
};

/** Why Following is off, when that wasn't the producer's choice. */
export function observerProblem(observer: { problem?: string | null } | undefined): ObserverProblem | null {
  return PROBLEMS[observer?.problem ?? ''] ?? null;
}
