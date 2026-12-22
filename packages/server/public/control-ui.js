export const $ = (selector) => document.querySelector(selector);
export const esc = (value) => String(value ?? '').replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char]);

/** Decode base64url UTF-8 payloads (module/inspection shell meta) without relying on Buffer. */
export function decodeBase64UrlUtf8(value) {
    const padded = String(value).replace(/-/g, '+').replace(/_/g, '/');
    const base64 = padded + '='.repeat((4 - (padded.length % 4)) % 4);
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    return new TextDecoder().decode(bytes);
}

/** Build fetch init; always keeps `method` even when there is no body (DELETE / GET). */
export function requestInit({ method = 'GET', body } = {}) {
    if (body === undefined) return { method, cache: 'no-store' };
    return {
        method,
        headers: { 'content-type': 'application/json; charset=utf-8' },
        body: JSON.stringify(body),
    };
}

export async function request(route, body, options = {}) {
    const method = options.method ?? (body === undefined ? 'GET' : 'POST');
    const response = await fetch(route, requestInit({ method, body }));
    const result = await response.json();
    if (!response.ok) throw new Error(result.error ?? 'Request failed');
    return result;
}

export const post = (action, body = {}) => request(`/api/${action}`, body, { method: 'POST' });
export const sourcePath = (id, page) => `/m/${id}/${page}`;

export function sourceUrl(path, settings, program) {
    const [, , module, source] = path.split('/');
    const saved = settings.sourceOptions?.[module]?.[source];
    if (!saved && program.split('?')[0] === path) return program;
    const options = new URLSearchParams(saved);
    return options.size ? `${path}?${options}` : path;
}

export function feedback(element, message = '', error = false) {
    element.hidden = !message;
    element.textContent = message;
    element.classList.toggle('error', error);
}

let toastTimer;
export function notify(message) {
    const toast = $('#toast');
    feedback(toast, message);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => feedback(toast), 3000);
}

export async function copyField(field) {
    try {
        await navigator.clipboard.writeText(field.value);
        notify('URL copied');
    } catch {
        field.focus();
        field.select();
        notify('URL selected for copying');
    }
}

export async function running(button, status, action) {
    if (button?.disabled) return;
    if (button) button.disabled = true;
    if (status) feedback(status);
    try { return await action(); }
    catch (error) {
        if (status) feedback(status, error.message, true);
        else notify(error.message);
    } finally {
        if (button) button.disabled = false;
    }
}

export function clockText(seconds) {
    if (!Number.isFinite(seconds)) return '--:--';
    const value = Math.floor(Math.abs(seconds));
    return `${seconds < 0 ? '−' : ''}${Math.floor(value / 60)}:${String(value % 60).padStart(2, '0')}`;
}

export function currentTheme() {
    return document.documentElement.dataset.theme === 'hidden-king' ? 'hidden-king' : 'archmother';
}
