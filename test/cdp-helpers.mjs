// Helpers for driving the running Ownora window over CDP.
// The app must run with: ./node_modules/.bin/electron . --remote-debugging-port=9222
// Usage:
//   node test/cdp-helpers.mjs state
//   node test/cdp-helpers.mjs eval "<js expression>"
//   node test/cdp-helpers.mjs screenshot out.png [width] [height]

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import os from 'node:os';

const run = promisify(execFile);
const PORT = process.env.OWNORA_CDP_PORT || '9222';

async function getPage() {
  const raw = await run('curl', ['-s', `http://127.0.0.1:${PORT}/json/list`]);
  const list = JSON.parse(raw.stdout);
  const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
  if (!page) throw new Error(`No app page on port ${PORT}. Start the app with --remote-debugging-port=${PORT}.`);
  return page;
}

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    this.exceptions = [];
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.method === 'Runtime.exceptionThrown') {
        this.exceptions.push(msg.params.exceptionDetails?.exception?.description || msg.params.exceptionDetails?.text || 'exception');
      }
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const i = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(i, { resolve, reject });
      this.ws.send(JSON.stringify({ id: i, method, params }));
    });
  }
  async eval(expression) {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  }
}

export async function connect() {
  const page = await getPage();
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve);
    ws.addEventListener('error', () => reject(new Error('CDP connect failed')));
  });
  const cdp = new Cdp(ws);
  await cdp.send('Runtime.enable');
  return cdp;
}

export async function waitFor(desc, fn, timeoutMs = 60000, interval = 250) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, interval));
  }
  throw new Error(`Timeout (${timeoutMs} ms) waiting for: ${desc}`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const cmd = process.argv[2] || 'state';
  const cdp = await connect();

  if (cmd === 'state') {
    const info = await cdp.eval(`(async () => {
      const s = await window.ownora.getState();
      return {
        sensitivity: (s.settings && s.settings.sensitivity) || 'normal',
        selectValue: (document.querySelector('#sysSensitivity')||{}).value || null,
        transcript: (document.querySelector('#transcript')?.value || '').trim().slice(0, 200),
        talkStatus: (document.querySelector('#talkStatus')?.textContent || '').trim().slice(0, 200),
        sysAudioBtn: (document.querySelector('#btnSysAudio')?.textContent || '').trim(),
        autoAnswer: !!(document.querySelector('#autoAnswer')?.checked),
        capturedCardVisible: !document.querySelector('#capturedCard')?.classList.contains('hidden'),
        coachActive: !!document.querySelector('#tab-coach')?.classList.contains('active'),
        capturedCount: document.querySelectorAll('#capturedList .capRow').length,
      };
    })()`);
    console.log(JSON.stringify(info, null, 2));
    cdp.ws.close();
    return;
  }

  if (cmd === 'screenshot') {
    const out = process.argv[3] || path.join(process.env.TEMP || os.tmpdir(), 'ownora-shot.png');
    const w = Number(process.argv[4] || 1000);
    const h = Number(process.argv[5] || 900);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
    const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(out, Buffer.from(shot.data, 'base64'));
    console.log('saved', out, w + 'x' + h);
    cdp.ws.close();
    return;
  }

  const out = await cdp.eval(cmd);
  console.log(typeof out === 'string' ? out : JSON.stringify(out, null, 2));
  cdp.ws.close();
}

main().catch((err) => {
  console.error('CDP error:', err.message);
  process.exit(1);
});
