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
    if (r.exceptionDetails) console.log(label, 'THREW =>', r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    else console.log(label, '=>', JSON.stringify(r.result.value));
  } catch (e) {
    console.log(label, 'ERR =>', e.message);
  }
}

const wav = 'C:\\Users\\ganes\\AppData\\Local\\Temp\\ownora-captured-test.wav';
const b64 = await run('powershell.exe', ['-NoProfile', '-Command', `[Convert]::ToBase64String([IO.File]::ReadAllBytes('${wav.replace(/'/g, "''")}'))`]);
const base64Text = b64.stdout.trim();
console.log('base64 chars:', base64Text.length);

const expr = `(async () => {
  const r = await window.ownora.transcribe({ base64: ${JSON.stringify(base64Text)}, mime: 'audio/wav' });
  return r.text;
})()`;
await tryExpr('transcribe', expr);
await new Promise((r) => setTimeout(r, 2000));
await tryExpr('transcript-after', 'document.querySelector("#transcript")?.value.slice(0, 200)');
await tryExpr('rows', 'document.querySelectorAll("#capturedList .capItem").length');
await tryExpr('status', '(document.querySelector("#talkStatus")?.textContent || "").slice(0, 200)');

ws.close();
process.exit(0);
