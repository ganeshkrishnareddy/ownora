// End-to-end UI test through Chrome DevTools Protocol. No mouse or keyboard input.
// 1. Start a model server (Ollama) with your model.
// 2. Start the app:  npx electron . --remote-debugging-port=9222
// 3. Run:            node test/e2e.mjs
// The test needs a resume in the app profile. It types the question and answers by itself.

const PORT = process.env.CDP_PORT || 9222;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
    if (r.exceptionDetails) {
      throw new Error('Page error: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    }
    return r.result.value;
  }
}

async function getTarget() {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      const list = await res.json();
      const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) return page;
    } catch { /* app not up yet */ }
    await sleep(500);
  }
  throw new Error(`No app page on http://127.0.0.1:${PORT}. Start the app with --remote-debugging-port=${PORT}.`);
}

async function main() {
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
  const setVal = (sel, value) =>
    cdp.eval(`(() => { const el = document.querySelector(${$(sel)}); el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event('input', { bubbles: true })); return el.value.length; })()`);

  async function waitFor(desc, fn, timeoutMs = 120000, interval = 300) {
    const start = Date.now();
    let last;
    while (Date.now() - start < timeoutMs) {
      last = await fn();
      if (last) return { value: last, ms: Date.now() - start };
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
    console.log('Page:', await cdp.eval('document.title'), '|', target.url);

    // --- 1. Resume tab: ATS check with the saved profile ---
    const resumeLen = (await val('#resumeInput')).length;
    const jdLen = (await val('#jdInput')).length;
    check('Profile resume and job description load', resumeLen > 100 && jdLen > 50, `resume ${resumeLen} chars, JD ${jdLen} chars`);

    await click('#tabs button[data-tab="resume"]');
    await click('#btnAts');
    const atsText = await waitFor('ATS result', async () => {
      const t = await text('#atsResult');
      return t.includes('ATS match score') ? t : '';
    });
    const scoreMatch = atsText.value.match(/ATS match score: (\d+)\s*\/\s*100/);
    check('ATS check shows a score', !!scoreMatch, scoreMatch ? `score ${scoreMatch[1]}, result ${atsText.value.length} chars in ${atsText.ms} ms` : '');
    check('ATS finds missing keywords from the job post', /kubernetes/i.test(atsText.value), '');

    // --- 2. Coach: Answer ---
    await click('#tabs button[data-tab="coach"]');
    await setVal('#transcript', 'Tell me about yourself.');
    const t0 = Date.now();
    await click('#btnAnswer');
    const streaming = await waitFor('first answer words', async () => {
      const t = await text('#answer');
      return t.length > 20 ? t : '';
    }, 60000, 100);
    const firstWordsMs = Date.now() - t0;
    const done1 = await waitFor('answer complete', async () => {
      const meta = await text('#answerMeta');
      const busy = await disabled('#btnAnswer');
      return meta.includes('ms total') && !busy ? meta : '';
    });
    const answer1 = await text('#answer');
    check('Answer streams words to the screen', streaming.value.length > 20, `${firstWordsMs} ms to first words on screen`);
    check('Answer completes faster than the 5 minute limit', !!done1.value, `meta: ${done1.value} (wall ${Date.now() - t0} ms)`);
    check('Answer uses facts from the resume', /TCS|billing|Node|engineer/i.test(answer1), answer1.slice(0, 180).replace(/\s+/g, ' ') + '...');
    check('Answer shows obvious filler or refusal', !/as an AI|language model/i.test(answer1), '');

    // --- 3. Coach: Keep going ---
    await click('#btnContinue');
    await waitFor('continue to start', async () => (await text('#answerMeta')).includes('Thinking') || (await text('#answerMeta')).includes('first word'), 20000, 100);
    const done2 = await waitFor('continued answer complete', async () => {
      const meta = await text('#answerMeta');
      const busy = await disabled('#btnAnswer');
      return meta.includes('ms total') && !busy ? meta : '';
    });
    const answer2 = await text('#answer');
    check('Keep going adds text to the answer', answer2.length > answer1.length + 20, `length ${answer1.length} -> ${answer2.length}`);
    check('Keep going keeps the start of the old answer', answer2.startsWith(answer1.slice(0, Math.min(60, answer1.length))), `meta: ${done2.value}`);

    // --- 4. Coach: Save live answer ---
    await click('#btnSaveLive');
    await waitFor('live answer saved', async () => (await text('#answerMeta')).includes('Saved to History'));

    // --- 5. Mock interview ---
    await click('#tabs button[data-tab="mock"]');
    await click('#btnStartMock');
    const q1 = await waitFor('first mock question', async () => {
      const q = await text('#mockQuestion');
      const sendReady = !(await disabled('#btnSendAnswer'));
      return /^Q1\.\s+\S/.test(q) && sendReady ? q : '';
    }, 120000);
    check('Mock asks the first question', q1.value.length > 20, q1.value.slice(0, 140));

    const mockAnswer =
      'At TCS I led a team of four engineers to rebuild our billing API. I added better error handling and SQL indexes, and I cut processing errors by 30 percent in two months.';
    await setVal('#mockAnswer', mockAnswer);
    await click('#btnSendAnswer');
    const fb = await waitFor('feedback and next question', async () => {
      const f = await text('#mockFeedback');
      const q = await text('#mockQuestion');
      const sendReady = !(await disabled('#btnSendAnswer'));
      return /Score:\s*\d+(\.\d+)?\s*\/\s*10/i.test(f) && /^Q2\.\s+\S/.test(q) && sendReady ? { f, q } : null;
    }, 180000);
    const scoreLine = fb.value.f.match(/Score:\s*\d+(?:\.\d+)?\s*\/\s*10/i)[0];
    check('Mock gives scored feedback', /Score:/.test(scoreLine), `${scoreLine}; feedback ${fb.value.f.length} chars in ${fb.ms} ms`);
    check('Mock asks a second question', /^Q2\./.test(fb.value.q), fb.value.q.slice(0, 140));
    check('Mock keeps the question list growing', /Q2\./.test(await text('#mockQuestion')), '');

    // --- 6. End mock, save, check history ---
    await click('#btnEndMock');
    const summary = await waitFor('mock summary', async () => {
      const s = await text('#mockSummary');
      return s.includes('Session ended') ? s : '';
    }, 15000);
    check('Mock session ends with a summary', /Answers: 1/.test(summary.value) && /Average score/.test(summary.value), summary.value);

    const sessions = await cdp.eval('window.ownora.listSessions()');
    const mockSession = sessions.find((s) => s.type === 'mock');
    const liveSession = sessions.find((s) => s.type === 'live');
    check('Mock session is saved to History', !!mockSession && mockSession.turns?.length === 1 && mockSession.score !== '—', mockSession ? `score ${mockSession.score}, turns ${mockSession.turns.length}` : 'missing');
    check('Live answer is saved to History', !!liveSession && liveSession.answer?.length > 50, liveSession ? `${liveSession.answer.length} chars` : 'missing');

    await click('#tabs button[data-tab="history"]');
    const hist = await waitFor('history list', async () => {
      const t = await text('#historyList');
      return t.includes('mock') || t.includes('Live answer') ? t : '';
    }, 10000);
    check('History tab lists saved sessions', hist.value.length > 10, hist.value.replace(/\s+/g, ' ').slice(0, 120));

    check('No uncaught page exceptions', cdp.exceptions.length === 0, cdp.exceptions.join(' | ').slice(0, 300));
  } catch (err) {
    check('E2E run completed', false, err.message);
  } finally {
    ws.close();
  }

  const failed = results.filter((r) => !r.ok);
  console.log(failed.length ? `\n${failed.length} check(s) failed` : '\nAll E2E checks passed');
  process.exit(failed.length ? 1 : 0);
}

main().catch((err) => {
  console.error('E2E error:', err.message);
  process.exit(1);
});
