// End-to-end test for call audio: system sound -> Ownora -> local speech-to-text -> transcript.
// Needs: Windows with a sound output device, a local speech server (for example faster-whisper-server),
// the STT URL set in Ownora Settings, and the app started with:
//   ./node_modules/.bin/electron . --remote-debugging-port=9222
// Run: node test/e2e-sysaudio.mjs
// The test plays a spoken question through the computer's speakers by itself.

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const run = promisify(execFile);
const PORT = process.env.CDP_PORT || 9222;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const QUESTION = 'Tell me about a time you solved a hard problem at work.';
const wavPath = path.join(os.tmpdir(), 'ownora-test-question.wav');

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
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) return page;
    } catch { /* app not up yet */ }
    await sleep(500);
  }
  throw new Error(`No app page on http://127.0.0.1:${PORT}. Start the app with --remote-debugging-port=${PORT}.`);
}

async function ensureWav() {
  if (fs.existsSync(wavPath) && fs.statSync(wavPath).size > 10000) return;
  const p = wavPath.replace(/'/g, "''");
  const ps =
    'Add-Type -AssemblyName System.Speech; ' +
    '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer; ' +
    `$s.SetOutputToWaveFile('${p}'); $s.Rate = -1; $s.Speak('${QUESTION}'); $s.Dispose()`;
  await run('powershell.exe', ['-NoProfile', '-Command', ps], { timeout: 30000 });
}

async function playWav() {
  const p = wavPath.replace(/'/g, "''");
  await run('powershell.exe', ['-NoProfile', '-Command', `(New-Object Media.SoundPlayer '${p}').PlaySync()`], { timeout: 30000 });
}

async function main() {
  await ensureWav();
  const target = await getTarget();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve);
    ws.addEventListener('error', () => reject(new Error('CDP connect failed')));
  });
  const cdp = new Cdp(ws);
  await cdp.send('Runtime.enable');

  const $ = (sel) => JSON.stringify(sel);
  const text = (sel) => cdp.eval(`(document.querySelector(${$(sel)})?.textContent || '').trim()`);
  const val = (sel) => cdp.eval(`(document.querySelector(${$(sel)})?.value || '')`);
  const disabled = (sel) => cdp.eval(`!!document.querySelector(${$(sel)})?.disabled`);
  const click = (sel) => cdp.eval(`(() => { const el = document.querySelector(${$(sel)}); if (!el) throw new Error('missing ${sel}'); el.click(); return true; })()`);

  async function waitFor(desc, fn, timeoutMs = 60000, interval = 300) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const v = await fn();
      if (v) return { value: v, ms: Date.now() - start };
      await sleep(interval);
    }
    throw new Error(`Timeout (${timeoutMs} ms) waiting for: ${desc}`);
  }

  const results = [];
  const check = (name, ok, detail) => {
    results.push({ name, ok, detail });
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
  };

  try {
    const sttUrl = await cdp.eval('(async () => (await window.ownora.getState()).settings.sttUrl)()');
    check('Speech-to-text URL is set in Settings', !!sttUrl, String(sttUrl || '(empty)'));
    if (!sttUrl) throw new Error('Set the speech-to-text URL in Settings first.');

    // Clean state on the Coach tab.
    await click('#tabs button[data-tab="coach"]');
    await cdp.eval(`(() => {
      const t = document.querySelector('#transcript'); t.value = ''; t.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('#autoAnswer').checked = false;
      document.querySelector('#answer').textContent = '';
      document.querySelector('#answerMeta').textContent = '';
      return true;
    })()`);

    // Start listening to the computer's sound output.
    await click('#btnSysAudio');
    const started = await waitFor('call audio capture to start', async () => {
      const btn = await text('#btnSysAudio');
      const status = await text('#talkStatus');
      return btn === 'Stop call audio' && /Listening/i.test(status) ? status : '';
    }, 15000);
    check('Call audio capture starts', true, `status: ${started.value}`);

    // 1. Play the question. It must land in the transcript by itself.
    const t1 = Date.now();
    await playWav();
    const heard = await waitFor('transcript to contain the spoken question', async () => {
      const t = await val('#transcript');
      return /hard problem/i.test(t) ? t : '';
    }, 30000);
    const status1 = await text('#talkStatus');
    check('Spoken question lands in the transcript automatically', /solved the hard problem|solved a hard problem|hard problem at work/i.test(heard.value), `"${heard.value}" (${Date.now() - t1} ms after play start)`);
    check('Status shows what was heard', /^Heard:/.test(status1), status1.slice(0, 90));

    // 2. With "Answer after capture" on, a second spoken question must also start the answer.
    await cdp.eval(`(() => {
      document.querySelector('#autoAnswer').checked = true;
      document.querySelector('#answerMeta').textContent = '';
      document.querySelector('#answer').textContent = '';
      return true;
    })()`);
    await playWav();
    const twice = await waitFor('second utterance added to transcript', async () => {
      const t = await val('#transcript');
      return (t.match(/hard problem/gi) || []).length >= 2 ? t : '';
    }, 30000);
    check('Second question is appended to the transcript', (twice.value.match(/hard problem/gi) || []).length >= 2, twice.value.slice(-120));

    const answered = await waitFor('answer after capture to complete', async () => {
      const meta = await text('#answerMeta');
      const busy = await disabled('#btnAnswer');
      return /ms total/.test(meta) && !busy ? meta : '';
    }, 120000);
    const answer = await text('#answer');
    check('Answer after capture writes an answer from the resume', /TCS|billing|engineer|Node/i.test(answer) && answer.length > 80, `${answer.length} chars; ${answered.value}`);

    // 3. Stop listening.
    await click('#btnSysAudio');
    const stopped = await waitFor('capture to stop', async () => {
      const btn = await text('#btnSysAudio');
      const status = await text('#talkStatus');
      return btn === 'Listen to call audio' && /Stopped listening|Call audio capture ended/.test(status) ? status : '';
    }, 10000);
    check('Call audio capture stops', true, stopped.value);

    check('No uncaught page exceptions', cdp.exceptions.length === 0, cdp.exceptions.join(' | ').slice(0, 300));
  } catch (err) {
    check('Call audio E2E completed', false, err.message);
  } finally {
    ws.close();
  }

  const failed = results.filter((r) => !r.ok);
  console.log(failed.length ? `\n${failed.length} check(s) failed` : '\nAll call-audio checks passed');
  process.exit(failed.length ? 1 : 0);
}

main().catch((err) => {
  console.error('Call audio E2E error:', err.message);
  process.exit(1);
});
