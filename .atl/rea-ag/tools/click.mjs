const [x, y] = process.argv.slice(2).map(Number);
const ws = new WebSocket(`ws://127.0.0.1:54760/devtools/page/${process.env.TARGET || '223701FB6B8C744854C2ABE6A950240E'}`);
let id = 0; const send = (method, params) => new Promise(r => { const i = ++id; const h = (e) => { const m = JSON.parse(e.data); if (m.id === i) { ws.removeEventListener('message', h); r(m); } }; ws.addEventListener('message', h); ws.send(JSON.stringify({ id: i, method, params })); });
ws.onopen = async () => { for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }); console.log('clicked', x, y); ws.close(); };
