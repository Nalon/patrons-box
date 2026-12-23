// Transparent OBS source. Renders every route in settings.broadcastSources (falling back to the
// single program/broadcast route) as layered iframes. Each layer is a percentage box in 1920×1080
// canvas space; the iframe stays at the module's native size and is CSS-scaled into that box.
import { live } from '/static/live.js';
import { computeLayerLayout, normalizeNativeSize } from '/static/broadcast-layout.js';

const stage = document.getElementById('stage');
const own = new URLSearchParams(location.search);
/** @type {Map<string, { layer: HTMLDivElement, iframe: HTMLIFrameElement, transform: object, native: { width: number, height: number } }>} */
const frames = new Map();
/** @type {Record<string, { width: number, height: number }>} */
let sizes = {};
let revision = 0;

const fadeOut = (layer) => {
    layer.classList.remove('on');
    setTimeout(() => layer.remove(), 450);
};

function nativeFor(route) {
    return normalizeNativeSize(sizes[route]);
}

function place(entry) {
    const { layer, iframe, transform, native } = entry;
    const stageSize = {
        width: stage.clientWidth || 1920,
        height: stage.clientHeight || 1080,
    };
    const layout = computeLayerLayout(transform, native, stageSize);
    layer.style.left = `${layout.leftPct}%`;
    layer.style.top = `${layout.topPct}%`;
    layer.style.width = `${layout.widthPct}%`;
    layer.style.height = `${layout.heightPct}%`;

    const size = normalizeNativeSize(native);
    iframe.style.width = `${size.width}px`;
    iframe.style.height = `${size.height}px`;
    iframe.style.transformOrigin = 'top left';

    // Prefer measured wrapper pixels after the percentage box is in the DOM.
    // Wrapper size already includes t.scale, so iframe scale is wrapper / native only.
    const wrapperW = layer.clientWidth > 0 ? layer.clientWidth : layout.wrapperW;
    const wrapperH = layer.clientHeight > 0 ? layer.clientHeight : layout.wrapperH;
    const scaleX = wrapperW / size.width;
    const scaleY = wrapperH / size.height;
    iframe.style.transform = `scale(${scaleX}, ${scaleY})`;
    // On the frame, not the layer: the layer's own opacity does the fade in and out.
    iframe.style.opacity = String(transform.opacity ?? 1);
}

function placeAll() {
    for (const entry of frames.values()) place(entry);
}

function sourceUrl(choice) {
    if (!choice) return null;
    const source = new URL(choice, location.origin);
    if (source.origin !== location.origin || !source.pathname.startsWith('/m/')) return null;
    for (const [k, v] of own) if (!source.searchParams.has(k)) source.searchParams.set(k, v);
    return `${source.pathname}${source.search}`;
}

function routeKey(choice) {
    return String(choice ?? '').split('?')[0];
}

/**
 * Mount / update / unmount layers so unchanged sources keep their frames (no flicker).
 * @param {string[]} routes program URLs (path + optional saved options query)
 * @param {Record<string, {x?:number,y?:number,width?:number,height?:number,scale?:number,opacity?:number}>} positions
 * @param {Record<string, {width:number,height:number}>} [sourceSizes]
 */
function showAll(routes, positions = {}, sourceSizes = {}) {
    const request = ++revision;
    sizes = sourceSizes && typeof sourceSizes === 'object' ? sourceSizes : {};
    const wanted = [];
    const seen = new Set();
    for (const choice of routes) {
        const href = sourceUrl(choice);
        if (!href) continue;
        const key = routeKey(choice);
        if (seen.has(key)) continue;
        seen.add(key);
        wanted.push({ key, href, choice });
    }

    for (const [key, entry] of [...frames.entries()]) {
        if (!seen.has(key)) {
            frames.delete(key);
            fadeOut(entry.layer);
        }
    }

    if (!wanted.length) return;

    for (const [index, { key, href }] of wanted.entries()) {
        const transform = positions[key] ?? {};
        const native = nativeFor(key);
        let entry = frames.get(key);
        if (entry) {
            entry.transform = transform;
            entry.native = native;
            place(entry);
            // Restack with z-index: moving an iframe in the DOM would reload it on air.
            entry.layer.style.zIndex = String(index);
            // Only remount when the resolved URL (including options) changes.
            if (entry.iframe.dataset.href === href) continue;
            frames.delete(key);
            fadeOut(entry.layer);
        }
        const layer = document.createElement('div');
        layer.className = 'layer';
        layer.dataset.route = key;
        layer.style.zIndex = String(index);
        const iframe = document.createElement('iframe');
        iframe.dataset.href = href;
        iframe.dataset.route = key;
        iframe.title = `On-air module source ${key}`;
        iframe.src = href;
        entry = { layer, iframe, transform, native };
        place(entry);
        iframe.addEventListener('load', () => {
            setTimeout(() => {
                if (revision !== request && !frames.has(key)) { layer.remove(); return; }
                layer.classList.add('on');
            }, 350);
        }, { once: true });
        layer.appendChild(iframe);
        frames.set(key, entry);
        stage.appendChild(layer);
        // Recompute after insert so clientWidth/Height reflect the percentage box.
        place(entry);
    }
}

function activeRoutes(snapshot) {
    if (Array.isArray(snapshot?.programs) && snapshot.programs.length) return snapshot.programs;
    const settings = snapshot?.settings ?? {};
    const sources = Array.isArray(settings.broadcastSources) ? settings.broadcastSources.filter(Boolean) : [];
    if (sources.length) return sources;
    return snapshot?.program ? [snapshot.program] : [];
}

live('overlay', {
    hello: (d) => {
        // Only hidden: the layers stay loaded and keep updating, so they come back at once.
        stage.classList.toggle('blank', d.settings?.broadcastBlank === true);
        showAll(activeRoutes(d), d.settings?.sourcePositions ?? {}, d.sourceSizes ?? {});
    },
});

if (typeof ResizeObserver === 'function') {
    new ResizeObserver(() => placeAll()).observe(stage);
}
window.addEventListener('resize', placeAll);
