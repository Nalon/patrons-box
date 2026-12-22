// A minimal headless Chrome/Edge driver over the DevTools protocol (Node's built-in WebSocket): open a page at a
// size, wait for it to settle, save a PNG with a transparent background (as OBS shows it) and collect errors.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const candidates = () => [
    process.env.PATRONS_BOX_BROWSER,
    ...(process.platform === 'win32' ? [
        `${process.env['PROGRAMFILES']}\\Google\\Chrome\\Application\\chrome.exe`,
        `${process.env['PROGRAMFILES(X86)']}\\Google\\Chrome\\Application\\chrome.exe`,
        `${process.env.LOCALAPPDATA}\\Google\\Chrome\\Application\\chrome.exe`,
        `${process.env['PROGRAMFILES(X86)']}\\Microsoft\\Edge\\Application\\msedge.exe`,
        `${process.env['PROGRAMFILES']}\\Microsoft\\Edge\\Application\\msedge.exe`,
    ] : process.platform === 'darwin' ? [
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
        '/Applications/Chromium.app/Contents/MacOS/Chromium',
    ] : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge', '/snap/bin/chromium']),
].filter((file) => file && existsSync(file));

export const findBrowser = () => candidates()[0] ?? null;

export async function launchBrowser() {
    const executable = findBrowser();
    if (!executable) throw new Error('No Chrome, Edge or Chromium found for screenshots. Install one, or set PATRONS_BOX_BROWSER to its path');
    const profile = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-headless-'));
    const child = spawn(executable, [
        '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
        '--disable-gpu', '--hide-scrollbars', '--mute-audio', '--disable-extensions', 'about:blank',
    ], { stdio: 'ignore' });
    const portFile = path.join(profile, 'DevToolsActivePort');
    for (let i = 0; i < 100 && !existsSync(portFile); i++) await delay(100);
    if (!existsSync(portFile)) { child.kill(); throw new Error(`${path.basename(executable)} did not start in headless mode`); }
    const [port, route] = readFileSync(portFile, 'utf8').trim().split('\n');
    const socket = new WebSocket(`ws://127.0.0.1:${port}${route}`);
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = () => reject(new Error('Cannot connect to the headless browser')); });
    let next = 0;
    const pending = new Map();
    const listeners = new Set();
    socket.onmessage = ({ data }) => {
        const message = JSON.parse(data);
        if (message.id && pending.has(message.id)) {
            const { resolve, reject } = pending.get(message.id);
            pending.delete(message.id);
            if (message.error) reject(new Error(message.error.message)); else resolve(message.result);
        } else for (const listener of listeners) listener(message);
    };
    const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
        const id = ++next;
        pending.set(id, { resolve, reject });
        socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });

    async function screenshot(url, { width, height, file, settle = 2500, script }) {
        const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
        const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
        const problems = [];
        let loaded;
        const done = new Promise((resolve) => { loaded = resolve; });
        const listener = ({ method, params, sessionId: from }) => {
            if (from !== sessionId) return;
            if (method === 'Page.loadEventFired') loaded();
            else if (method === 'Runtime.exceptionThrown') problems.push(`exception: ${params.exceptionDetails.exception?.description ?? params.exceptionDetails.text}`.split('\n').slice(0, 3).join(' '));
            else if (method === 'Runtime.consoleAPICalled' && ['error', 'assert'].includes(params.type)) problems.push(`console.error: ${params.args.map((arg) => arg.value ?? arg.description ?? '').join(' ')}`);
            else if (method === 'Log.entryAdded' && params.entry.level === 'error') problems.push(`${params.entry.source}: ${params.entry.text}${params.entry.url ? ` (${params.entry.url})` : ''}`);
        };
        listeners.add(listener);
        try {
            for (const method of ['Page.enable', 'Runtime.enable', 'Log.enable']) await send(method, {}, sessionId);
            await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }, sessionId);
            await send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } }, sessionId);
            await send('Page.navigate', { url }, sessionId);
            await Promise.race([done, delay(15_000)]);
            if (script) {
                await delay(500);
                const { exceptionDetails } = await send('Runtime.evaluate', { expression: script, awaitPromise: true }, sessionId);
                if (exceptionDetails) problems.push(`script: ${exceptionDetails.exception?.description ?? exceptionDetails.text}`);
            }
            await delay(settle);
            const { data } = await send('Page.captureScreenshot', { format: 'png' }, sessionId);
            if (file) writeFileSync(file, Buffer.from(data, 'base64'));
            return { file, problems };
        } finally {
            listeners.delete(listener);
            await send('Target.closeTarget', { targetId }).catch(() => {});
        }
    }

    async function close() {
        try { socket.close(); } catch { /* already closed */ }
        child.kill();
        await delay(300);
        rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }

    return { screenshot, close, name: path.basename(executable) };
}
