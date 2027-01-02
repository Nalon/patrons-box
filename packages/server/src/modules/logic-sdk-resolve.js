// Resolve `@patrons-box/sdk` / `@patrons-box/sdk/*` for Logic scripts without writing node_modules links.
// Plain directory symlinks need Developer Mode (or admin) on Windows and the previous ensureLogicSdk
// path used recursive rmSync through a link, which can delete packages/sdk. Node 24 registerHooks
// maps the specifier in-process for the main thread and every worker that imports the loader.
import { createRequire, registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const sdkPackage = path.resolve(fileURLToPath(new URL('../../../sdk', import.meta.url)));
const sdkPkgFile = path.join(sdkPackage, 'package.json');
const sdkExports = JSON.parse(readFileSync(sdkPkgFile, 'utf8')).exports ?? {};
const requireFromSdk = createRequire(sdkPkgFile);

let registered = false;

/** Absolute path of the app SDK package (packages/sdk). */
export function logicSdkPackageRoot() {
    return sdkPackage;
}

/**
 * Map an `@patrons-box/sdk` import specifier to a filesystem path via the SDK package.json exports.
 * @param {string} specifier
 * @returns {string | null} absolute file path, or null when the export is missing / not a file
 */
export function resolveLogicSdkPath(specifier) {
    if (specifier !== '@patrons-box/sdk' && !specifier.startsWith('@patrons-box/sdk/')) return null;
    const subpath = specifier === '@patrons-box/sdk'
        ? '.'
        : `./${specifier.slice('@patrons-box/sdk/'.length)}`;
    const target = sdkExports[subpath];
    if (typeof target !== 'string') return null;
    try {
        return requireFromSdk.resolve(target);
    } catch {
        return null;
    }
}

/** Register the resolve hook once per thread (main or worker). Safe to call repeatedly. */
export function registerLogicSdkResolve() {
    if (registered) return;
    registered = true;
    registerHooks({
        resolve(specifier, context, nextResolve) {
            const file = resolveLogicSdkPath(specifier);
            if (!file) return nextResolve(specifier, context);
            return { shortCircuit: true, url: pathToFileURL(file).href };
        },
    });
}
