// uso: node cdp.mjs eval <archivo.js> | shot <salida.png> [x y w h] | type <archivo.txt> | enter | move x y
import fs from 'node:fs';
const TARGET = process.env.TARGET || '223701FB6B8C744854C2ABE6A950240E';
const ws = new WebSocket(`ws://127.0.0.1:54760/devtools/page/${TARGET}`);
let id = 0; const pend = new Map();
const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pend.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { const p = pend.get(m.id); pend.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result); } };
ws.onopen = async () => {
  try {
    const [cmd, arg, ...rest] = process.argv.slice(2);
    if (cmd === 'eval') {
      const r = await send('Runtime.evaluate', { expression: fs.readFileSync(arg, 'utf8'), returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) console.error(JSON.stringify(r.exceptionDetails).slice(0, 2000));
      const v = r.result.value; console.log(typeof v === 'string' ? v : JSON.stringify(v, null, 1));
    } else if (cmd === 'type') {
      await send('Input.insertText', { text: fs.readFileSync(arg, 'utf8') }); console.log('typed');
    } else if (cmd === 'enter') {
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
      console.log('enter');
    } else if (cmd === 'move') {
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: Number(arg), y: Number(rest[0]) }); console.log('moved');
    } else if (cmd === 'shot') {
      const p = { format: 'png' };
      if (rest.length === 4) { const [x, y, w, h] = rest.map(Number); p.clip = { x, y, width: w, height: h, scale: 1.25 }; }
      const r = await send('Page.captureScreenshot', p);
      fs.writeFileSync(arg, Buffer.from(r.data, 'base64')); console.log('ok', arg);
    }
  } catch (e) { console.error(e.message); }
  ws.close();
};
