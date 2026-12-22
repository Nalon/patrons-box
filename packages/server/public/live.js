// Live updates from the app over a WebSocket, shared by the overlay and the control page.
// A WebSocket does not count against the browser's limit of 6 HTTP connections per server
// (Server-Sent Events did: with 5+ overlay/control tabs open, new page loads queued and the page
// was slow to load). Reconnects by itself; on every (re)connect the server sends a fresh 'hello'.
//   live(role, { hello(data) {...}, state(data) {...}, ... }, { onOpen, onDown })
export function live(role, handlers, { onOpen, onDown } = {}) {
    let delay = 500;
    const open = () => {
        const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?role=${encodeURIComponent(role)}`);
        ws.onopen = () => { delay = 500; onOpen?.(); };
        ws.onmessage = (m) => {
            let msg;
            try { msg = JSON.parse(m.data); } catch { return; }
            handlers[msg.type]?.(msg.data);
        };
        ws.onclose = () => { onDown?.(); setTimeout(open, delay); delay = Math.min(delay * 2, 5000); };
    };
    open();
}
