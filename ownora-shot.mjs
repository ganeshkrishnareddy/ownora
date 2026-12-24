// Screenshot the running Ownora window via CDP.
// Usage: node "%TEMP%\ownora-shot.mjs" out.png [width] [height]
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import os from 'node:os';

const run = promisify(execFile);
const PORT = process.env.OWNORA_CDP_PORT || '9222';
const OUT = process.argv[2] || path.join(process.env.TEMP || os.tmpdir(), 'ownora-shot.png');
const W = Number(process.argv[3] || 1000);
const H = Number(process.argv[4] || 900);

async function getPage() {
  const raw = await run('curl', ['-s', `http://127.0.0.1:${PORT}/json/list`]);
  const list = JSON.parse(raw.stdout);
  const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
  if (!page) throw new Error(`No app page on port ${PORT}`);
  return page;
}

const page = await getPage();
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  ws.addEventListener('open', resolve);
  ws.addEventListener('error', () => reject(new Error('CDP connect failed')));
});

let id = 0;
const pending = new Map();
ws.addEventListener('message', (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(new Error(msg.error.message));
    else resolve(msg.result);
  }
});
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const i = ++id;
  pending.set(i, { resolve, reject });
  ws.send(JSON.stringify({ id: i, method, params }));
});

await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
const shot = await send('Page.captureScreenshot', { format: 'png' });
fs.writeFileSync(OUT, Buffer.from(shot.data, 'base64'));
console.log('saved', OUT, W + 'x' + H);
ws.close();
process.exit(0);
