// Test the "Recent captured questions" list and the call-audio sensitivity control.
// Needs the app running with a debug port:
//   ./node_modules/.bin/electron . --remote-debugging-port=9222
// Run: node test/e2e-captured.mjs
//
// It does not need a real call. It drives the app's own transcribe function with
// a spoken question, then checks that the question lands in the transcript and
// the recent list, that the sensitivity selector saves, and that Fix and Try
// again work.

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const run = promisify(execFile);
const PORT = process.env.CDP_PORT || '9222';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const QUESTION = 'Tell me about a time you solved a hard problem at work.';
const FIXED = 'Tell me about a time you moved a service to a new server.';
const MIME = 'audio/wav';

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.waiting = new Map();
    this.exceptions = [];
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.method === 'Runtime.exceptionThrown') {
        this.exceptions.push(msg.params.exceptionDetails?.exception?.description || msg.params.exceptionDetails?.text || 'exception');
      }
      if (msg.id && this.waiting.has(msg.id)) {
        const { resolve, reject } = this.waiting.get(msg.id);
        this.waiting.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error('Page error: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r.result.value;
  }
}

async function getTarget() {
  for (let i = 0; i < 60; i++) {
    try {
      const list = JSON.parse((await run('curl', ['-s', `http://127.0.0.1:${PORT}/json/list`])).stdout);
      const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) return page;
    } catch { /* app not up yet */ }
    await sleep(500);
  }
  throw new Error(`No app page on port ${PORT}. Start the app with --remote-debugging-port=${PORT}.`);
}

async function ensureWav() {
  const wavPath = path.join(os.tmpdir(), 'ownora-captured-test.wav');
  if (fs.existsSync(wavPath) && fs.statSync(wavPath).size > 10000) return wavPath;
  const p = wavPath.replace(/'/g, "''");
  const ps =
    'Add-Type -AssemblyName System.Speech; ' +
    '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer; ' +
    `$s.SetOutputToWaveFile('${p}'); $s.Rate = -1; $s.Speak('${QUESTION}'); $s.Dispose()`;
  await run('powershell.exe', ['-NoProfile', '-Command', ps], { timeout: 30000 });
  return wavPath;
}

async function main() {
  const wavPath = await ensureWav();
  const b64 = await run('powershell.exe', ['-NoProfile', '-Command', `[Convert]::ToBase64String([IO.File]::ReadAllBytes('${wavPath.replace(/'/g, "''")}'))`]);
  const base64Text = b64.stdout.trim();
  if (base64Text.length < 10000) throw new Error('Could not read the test wav file.');

  const target = await getTarget();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve);
    ws.addEventListener('error', () => reject(new Error('CDP connect failed')));
  });
  const cdp = new Cdp(ws);
  await cdp.send('Runtime.enable');

  const results = [];
  const check = (name, ok, detail) => {
    results.push({ name, ok, detail });
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
  };
  async function waitFor(desc, fn, timeoutMs = 60000, interval = 250) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const v = await fn();
      if (v) return v;
      await sleep(interval);
    }
    throw new Error(`Timeout (${timeoutMs} ms) waiting for: ${desc}`);
  }
  const val = (sel) => cdp.eval(`(document.querySelector(${JSON.stringify(sel)})?.value || '')`);
  const text = (sel) => cdp.eval(`(document.querySelector(${JSON.stringify(sel)})?.textContent || '').trim()`);
  const click = (sel) => cdp.eval(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) throw new Error('missing ${sel}'); el.click(); return true; })()`);
  const evalJs = (expression) => cdp.eval(expression);

  // The app's own transcribe, wrapped so the test can await it.
  const setupTranscribe = 'window.__ownoraTestTranscribe = function(b64) { return window.ownora.transcribe({ base64: b64, mime: String.fromCharCode(97,117,100,105,111,47,119,97,118) }).then(r => r.text); };'
  const callTranscribe = (b64) => 'window.__ownoraTestTranscribe(' + JSON.stringify(b64) + ')';
  const evalAsync = (fn, arg) => cdp.eval('(' + fn + ')(' + JSON.stringify(arg) + ')');

  try {
    const sttUrl = await cdp.eval('(async () => (await window.ownora.getState()).settings.sttUrl)()');
    check('Speech-to-text URL is set', !!sttUrl, String(sttUrl || '(empty)'));

    // Open the Coach tab and clear any old text.
    await click('#tabs button[data-tab="coach"]');
    await evalJs(`(() => {
      const t = document.querySelector('#transcript');
      t.value = '';
      t.dispatchEvent(new Event('input', { bubbles: true }));
      const a = document.querySelector('#answer');
      a.textContent = '';
      document.querySelector('#answerMeta').textContent = '';
      return true;
    })()`);

    // 1. Sensitivity control: options, saved value, and saving a change.
    const opts = await cdp.eval(`Array.from(document.querySelectorAll('#sysSensitivity option')).map(o => o.value).join(',')`);
    check('Sensitivity options are Low, Normal, High', opts === 'low,normal,high', opts);

    const before = await waitFor('sensitivity selector to show a value', async () => {
      const v = await cdp.eval(`document.querySelector('#sysSensitivity')?.value || null`);
      return v || null;
    }, 5000);
    check('Sensitivity selector shows a saved value', !!before, `value: ${before}`);

    await evalJs(`(() => {
      const s = document.querySelector('#sysSensitivity');
      s.value = 'high';
      s.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    const savedHigh = await waitFor('settings to save high sensitivity', async () => {
      const v = await cdp.eval('(await window.ownora.getState()).settings.sensitivity');
      return v === 'high' ? v : '';
    }, 10000);
    check('Choosing High saves the setting', savedHigh === 'high', `stored: ${savedHigh}`);

    // 2. The app's own transcribe writes to the recent list and the transcript.
    await cdp.eval(setupTranscribe);
    const tr = await evalAsync('window.__ownoraTestTranscribe', base64Text);
    console.log('transcribed:', JSON.stringify(String(tr).slice(0, 120)));

    const after = await waitFor('question to appear in the transcript', async () => {
      const t = await val('#transcript');
      return /hard problem/i.test(t) ? t : '';
    }, 20000);
    check('Spoken question lands in the transcript', /hard problem/i.test(after), `"${after.slice(-120)}"`);

    const capRows = await waitFor('recent captured row to appear', async () => {
      const n = await cdp.eval(`document.querySelectorAll('#capturedList .capItem').length`);
      return n > 0 ? n : 0;
    }, 20000);
    check('Recent captured questions list shows the item', capRows >= 1, `rows: ${capRows}`);

    const status = await text('#talkStatus');
    check('Status reports the audio was transcribed', /Transcrib|Added to transcript|Heard/i.test(status), status.slice(0, 120));

    // 3. Fix edits the item and updates the transcript.
    await evalJs(`(() => {
      const first = document.querySelector('#capturedList .capItem');
      if (!first) return false;
      const fix = Array.from(first.querySelectorAll('.capActions .ghost')).find(b => b.textContent === 'Fix');
      if (!fix) return false;
      fix.click();
      return true;
    })()`);
    const edited = await waitFor('edit box to open', async () => {
      const ok = await cdp.eval('(() => { const ta = document.querySelector("#capturedList textarea"); if (!ta) return false; ta.value = ' + JSON.stringify(FIXED) + '; ta.dispatchEvent(new Event("input", { bubbles: true })); return true; })()');
      return ok ? 'ready' : '';
    }, 5000);
    check('Fix opens an edit box', edited === 'ready', edited);

    await evalJs(`(() => {
      const row = document.querySelector('#capturedList .capItem');
      const save = Array.from(row.querySelectorAll('.capActions .ghost')).find(b => b.textContent === 'Save');
      if (save) save.click();
      return true;
    })()`);
    await sleep(1200);
    const fixedTranscript = await val('#transcript');
    check('Fix updates the transcript with the new text', /new server/i.test(fixedTranscript), `"${fixedTranscript.slice(-160)}"`);

    // 4. Try again re-sends the audio and keeps the list in one row.
    const beforeAgain = await cdp.eval(`document.querySelectorAll('#capturedList .capItem').length`);
    await evalJs(`(() => {
      const row = document.querySelector('#capturedList .capItem');
      const btn = Array.from(row.querySelectorAll('.capActions .ghost')).find(b => b.textContent === 'Try again');
      if (btn) btn.click();
      return true;
    })()`);
    await sleep(2500);
    const afterAgain = await cdp.eval(`document.querySelectorAll('#capturedList .capItem').length`);
    const transcriptAfterAgain = await val('#transcript');
    check('Try again keeps one row per captured question', beforeAgain === afterAgain, `before: ${beforeAgain}, after: ${afterAgain}`);
    check('Try again keeps the text in the transcript', /new server/i.test(transcriptAfterAgain) || /hard problem/i.test(transcriptAfterAgain), `"${transcriptAfterAgain.slice(-120)}"`);

    check('No uncaught page exceptions', cdp.exceptions.length === 0, cdp.exceptions.join(' | ').slice(0, 300));

    // Restore the stored sensitivity so the next run is not affected.
    await evalJs(`(() => {
      const s = document.querySelector('#sysSensitivity');
      s.value = 'normal';
      s.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    await sleep(1500);
  } catch (err) {
    check('Captured questions E2E completed', false, err.message);
  } finally {
    ws.close();
  }

  const failed = results.filter((r) => !r.ok);
  console.log(failed.length ? `\n${failed.length} check(s) failed` : '\nAll captured-question checks passed');
  process.exit(failed.length ? 1 : 0);
}

main().catch((err) => {
  console.error('Captured-question E2E error:', err.message);
  process.exit(1);
});
