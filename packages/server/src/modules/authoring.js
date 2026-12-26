// Scaffolding for `npm run module -- new`.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { modulesRoot } from './loader.js';
import { validId } from './manager.js';

export const templatesRoot = fileURLToPath(new URL('../../../cli/templates', import.meta.url));
const TEXT = /\.(?:json|html|js|mjs|css|md|txt|svg)$/i;
const reserved = new Set(['files', 'control', 'sdk', 'schema']);
const kinds = new Set(['sources', 'logic', 'analytics']);
const USERNAME = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;
const REPOSITORY = /^https:\/\/github\.com\/[A-Za-z0-9-]+\/[A-Za-z0-9._-]+(?:\/\S*)?$/;

const titleCase = (id) => id.split('-').map((word) => word[0].toUpperCase() + word.slice(1)).join(' ');

function fill(directory, values) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
        const file = path.join(directory, entry.name);
        if (entry.isDirectory()) { fill(file, values); continue; }
        if (!TEXT.test(entry.name)) continue;
        let text = readFileSync(file, 'utf8');
        for (const [key, value] of Object.entries(values)) text = text.replaceAll(key, value);
        writeFileSync(file, text);
    }
}

/** Copy a template into modules/<id>/. Refuses to touch an existing folder. */
export function createModule({ id, kind = 'sources', name, author, github, root = modulesRoot }) {
    if (!validId(id) || reserved.has(id)) throw new Error('Module IDs use lower-case letters, digits and single hyphens, e.g. kill-ticker');
    if (!kinds.has(kind)) throw new Error('kind must be sources, logic or analytics');
    const title = String(name ?? '').trim() || titleCase(id);
    if (title.length > 80 || /[<>"\\]/.test(title)) throw new Error('Use a plain module name of up to 80 characters');
    const by = String(author ?? '').trim().replace(/^@/, '');
    if (!by) throw new Error('Every module needs an author. Pass --author <your GitHub username>');
    if (!USERNAME.test(by)) throw new Error('The author is a GitHub username: letters, digits and single hyphens, up to 39 characters');
    const link = String(github ?? '').trim().replace(/\/+$/, '');
    if (!link) throw new Error('Every module needs the GitHub link where it is hosted. Pass --github https://github.com/<owner>/<repo>');
    if (!REPOSITORY.test(link) || /["<>\\]/.test(link)) throw new Error('The GitHub link looks like https://github.com/<owner>/<repo>, optionally down to the module folder');
    const target = path.join(root, id);
    if (existsSync(target)) throw new Error(`modules/${id} already exists. Choose another ID`);
    mkdirSync(root, { recursive: true });
    const stage = path.join(root, `.new-${id}-${process.pid}`);
    try {
        cpSync(path.join(templatesRoot, kind), stage, { recursive: true, errorOnExist: true });
        fill(stage, { __MODULE_ID__: id, __MODULE_NAME__: title, __MODULE_AUTHOR__: by, __MODULE_GITHUB__: link });
        renameSync(stage, target);
    } finally {
        rmSync(stage, { recursive: true, force: true });
    }
    return { id, kind, name: title, author: by, github: link, dir: target, prompt: agentPrompt({ id, kind, dir: target, root }) };
}

/** A ready-made prompt for a coding agent working on this module. */
export function agentPrompt({ id, kind, dir, root = modulesRoot }) {
    const repository = fileURLToPath(new URL('../../../../', import.meta.url));
    const relative = dir && path.relative(repository, dir);
    const where = !dir ? `modules/${id}` : relative && !relative.startsWith('..') && !path.isAbsolute(relative) ? relative.split(path.sep).join('/') : dir;
    // Commands run from the repository root; a modules folder other than the default needs --modules.
    const flag = path.resolve(root) === path.resolve(repository, 'modules') ? '' : ` --modules "${path.resolve(root)}"`;
    const kindLabel = kind === 'logic' ? 'Logic module (a server script plus a browser source)'
        : kind === 'analytics' ? 'analytics-only Logic module (server script, a report declared as `inspection`, no OBS sources)'
            : 'Sources module (browser pages only)';
    const lines = [
        `You are building ${kind === 'analytics' ? 'a match report' : 'a broadcast graphic'} for Deadlock: a Patron's Box module.`,
        `It lives in ${where}/ and already works: it is a ${kindLabel} made from the template.`,
        '',
        kind === 'analytics'
            ? 'What it should show: <describe the analytics: what tallies or breakdowns, how the report looks, what to export>'
            : 'What it should show: <describe the graphic: what data, how it looks, when it updates>',
        '',
        'Read docs/module-guide.md first. Find the data you need in docs/data-reference.md (field names, examples, sizes); the SDK types are in packages/sdk/module.d.ts.',
        `Work loop: edit the files, then run \`npm run module -- test ${id}${flag}\` from the repository root. Fix every error it reports and check the screenshots it saves (live data from the newest stored replay and live recording${kind === 'analytics' ? ', and the report' : ', and demo data'}). Repeat until it passes.`,
    ];
    if (kind !== 'analytics') {
        lines.push('If the module computes or collects results (tallies, records, events), also give it a match report, declared as `inspection` ("Match reports" in the guide); `test` screenshots it too.');
    }
    if (kind === 'analytics') {
        lines.push('The report declares how many matches it can show at once with "matches": "single" or "many" ("One match or several" in the guide). Keep "single" unless the page draws several matches from `m.matches`.');
    }
    lines.push(
        kind === 'analytics'
            ? 'Style the report with /sdk/report.css ("Report styles" in the guide): it has the app\'s look in both themes, so inspection.css holds only what this report adds.'
            : 'Take colours and fonts from /sdk/tokens.css ("Colours, fonts and names" in the guide), and style a report or control page with /sdk/report.css.',
        'Get hero and item names from ui.heroName(id) and ui.itemName(id); never write a list of names into the module.',
    );
    if (kind !== 'analytics') {
        lines.push('Required: every browser source shows the "Stats as of" clock with ui.statsAsOf(m, element), as the template does. `module test` rejects a source without it.');
    }
    lines.push(
        'Keep README.md complete and non-empty: purpose/surface (broadcast / analytics / both), routes/options/exports, data requirements (data.use / data.request / data.inputs), and develop/test commands. `module test` rejects a missing or empty README.',
        `Then run \`npm run module -- pack ${id}${flag}\`.`,
        '',
        'Rules: it must work on both the live CDN stream and Valve replays; no npm packages or build step; only relative paths inside the module folder (plus /sdk/); never show team chat or pings.',
        kind === 'analytics'
            ? 'When you are done, tell me what the report shows, show me the screenshots, and list anything that was hard or unclear in the guide.'
            : 'When you are done, tell me what the graphic shows, show me the screenshots, and list anything that was hard or unclear in the guide.',
    );
    return lines.join('\n');
}
