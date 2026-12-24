// Finds Deadlock's console.log when the producer turns Following on or picks a location. It only looks at files, once
// per request, and never waits long: Windows can take over 20 seconds to give up on a PC that is switched off.
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';

const LOOK_MS = 3000;
const GAME = path.join('steamapps', 'common', 'Deadlock');
const LOG = path.join('game', 'citadel', 'console.log');

/** The file's details; null when it is missing, unreadable or doesn't answer in time. */
async function look(file) {
    let timer;
    const late = new Promise((resolve) => { timer = setTimeout(resolve, LOOK_MS, null); });
    try {
        return await Promise.race([stat(file).catch(() => null), late]);
    } finally {
        clearTimeout(timer);
    }
}

/**
 * @typedef {{ file: string, folder: boolean, exists: boolean, modified: number }} ConsoleLog
 * `folder` without `exists`: Deadlock is there, but it only writes console.log when launched with -condebug.
 */

/** @returns {Promise<ConsoleLog>} */
export async function checkConsoleLog(file) {
    const log = await look(file);
    return { file, folder: !!log || !!await look(path.dirname(file)), exists: !!log, modified: log?.mtimeMs ?? 0 };
}

const steamFolders = () => [process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', process.env.ProgramFiles || 'C:\\Program Files']
    .map((root) => path.join(root, 'Steam'));

/**
 * Look for Deadlock in Steam's default folder and the libraries listed there. Null when it isn't in any of them.
 * @returns {Promise<ConsoleLog|null>}
 */
export async function locateConsoleLog(steam = steamFolders()) {
    const libraries = new Set(steam);
    for (const folder of steam) {
        const list = await readFile(path.join(folder, 'steamapps', 'libraryfolders.vdf'), 'utf8').catch(() => '');
        for (const [, library] of list.matchAll(/"path"\s+"([^"]+)"/g)) libraries.add(path.normalize(library.replace(/\\\\/g, '\\')));
    }
    const logs = await Promise.all([...libraries].map((library) => checkConsoleLog(path.join(library, GAME, LOG))));
    return logs.filter((log) => log.folder).sort((a, b) => b.modified - a.modified)[0] ?? null;
}

/**
 * The console.log a producer means by a path: the file itself, deadlock.exe, or the Deadlock, Steam library or
 * `citadel` folder. The log may not exist yet, but its folder has to.
 * @returns {Promise<ConsoleLog>}
 */
export async function consoleLogAt(input) {
    const given = String(input ?? '').trim().replace(/^"(.*)"$/, '$1').trim();
    if (!path.isAbsolute(given)) throw new Error('Enter the full path, such as D:\\SteamLibrary\\steamapps\\common\\Deadlock');
    const found = await look(given);
    let candidates;
    if (found?.isDirectory()) {
        candidates = [LOG, path.join('citadel', 'console.log'), path.join(GAME, LOG)].map((name) => path.join(given, name));
        const direct = await checkConsoleLog(path.join(given, 'console.log'));
        if (direct.exists || path.basename(given).toLowerCase() === 'citadel') return direct;
    } else if (/^deadlock\.exe$/i.test(path.basename(given))) {
        candidates = [path.resolve(path.dirname(given), '..', '..', 'citadel', 'console.log')]; // game/bin/win64/deadlock.exe
    } else if (/\.log$/i.test(given)) {
        candidates = [given];
    } else if (found) {
        throw new Error('Choose console.log, deadlock.exe or the Deadlock folder');
    } else {
        throw new Error('Nothing was found there. If it is on another PC, check that the PC is on and shares the folder');
    }
    for (const file of candidates) {
        const log = await checkConsoleLog(file);
        if (log.folder) return log;
    }
    throw new Error(found?.isDirectory()
        ? 'Deadlock is not in that folder. Choose the Deadlock folder, or its console.log'
        : 'Nothing was found there. If it is on another PC, check that the PC is on and shares the folder');
}
