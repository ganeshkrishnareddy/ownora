import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
const list = JSON.parse((await run('curl', ['-s', 'http://127.0.0.1:9222/json/list'])).stdout);
const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', () => rej(new Error('ws fail'))); });
let id = 0;
const pending = new Map();
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) {
    const { resolve, reject } = pending.get(m.id);
    pending.delete(m.id);
    if (m.error) reject(new Error(m.error.message)); else resolve(m.result);
  }
});
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const i = ++id;
  pending.set(i, { resolve, reject });
  ws.send(JSON.stringify({ id: i, method, params }));
});

async function tryExpr(label, expression) {
  try {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    console.log(label, '=>', JSON.stringify(r.result));
  } catch (e) {
    console.log(label, 'ERR =>', e.message);
  }
}

await tryExpr('simple', '1+1');
await tryExpr('transcript', 'document.querySelector("#transcript")?.value.length');
await tryExpr('mark', 'window.__mark = 1; 42');
await tryExpr('readback', 'window.__mark');
await tryExpr('async1', '(async () => { const t = document.querySelector("#transcript"); return t ? t.value.length : -1; })()');

ws.close();
process.exit(0);
