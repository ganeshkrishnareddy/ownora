// Focused tests for the core modules. Uses a local mock model server, no real model needed.

import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import zlib from 'node:zlib';
import assert from 'node:assert/strict';
import { streamChat, listModels, supportsThinking } from '../src/core/llm.mjs';
import { analyzeAts } from '../src/core/ats.mjs';
import { buildMessages } from '../src/core/prompt.mjs';
import { loadJson, saveJson } from '../src/core/store.mjs';
import { sttEndpoint } from '../src/core/stt.mjs';
import { createServices, findOllamaExe, findSttExe, localEndpoint } from '../src/core/services.mjs';
import { detectHardware, recommendModel, ollamaInstallCommand, pullOllamaModel } from '../src/core/setup.mjs';
import { getFillers } from '../src/core/fillers.mjs';
import { extractResumeTextFromBuffer, extractResumeText } from '../src/core/resume-import.mjs';
import { buildVisionPrompt, streamVisionChat } from '../src/core/vision.mjs';
import { parseFeedbackRubric, formatSessionsMarkdown, formatSessionsCsv } from '../src/core/mock-v2.mjs';
import { normalizeCareerUrl, extractJobsFromHtml, extractJobsFromMarkdown, matchCareerPage } from '../src/core/career-match.mjs';

let lastChatBody = null;
let lastOpenAiBody = null;

function buildMinimalZip(files, { deflate = true } = {}) {
  const localParts = [];
  const cdParts = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const nameBuf = Buffer.from(name, 'utf8');
    const raw = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
    const data = deflate ? zlib.deflateRawSync(raw) : raw;
    const method = deflate ? 8 : 0;

    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); // local file header sig
    lh.writeUInt16LE(20, 4); // version needed
    lh.writeUInt16LE(method, 8);
    lh.writeUInt32LE(data.length, 18); // compressed size
    lh.writeUInt32LE(raw.length, 22); // uncompressed size
    lh.writeUInt16LE(nameBuf.length, 26);
    localParts.push(lh, nameBuf, data);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0); // central dir sig
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt32LE(data.length, 20);
    cd.writeUInt32LE(raw.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(offset, 42);
    cdParts.push(cd, nameBuf);

    offset += lh.length + nameBuf.length + data.length;
  }
  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(Object.keys(files).length, 8);
  eocd.writeUInt16LE(Object.keys(files).length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, cdBuf, eocd]);
}

function buildMinimalPdf(contentStream, { flate = false, encrypted = false } = {}) {
  const header = Buffer.from('%PDF-1.4\n', 'latin1');
  const streamBuf = flate ? zlib.deflateSync(Buffer.from(contentStream, 'latin1')) : Buffer.from(contentStream, 'latin1');
  const filter = flate ? ' /Filter /FlateDecode' : '';
  const encrypt = encrypted ? ' /Encrypt 99 0 R' : '';
  const objHeader = Buffer.from(`1 0 obj\n<< /Length ${streamBuf.length}${filter}${encrypt} >>\nstream\n`, 'latin1');
  const objFooter = Buffer.from('\nendstream\nendobj\n%%EOF\n', 'latin1');
  return Buffer.concat([header, objHeader, streamBuf, objFooter]);
}

const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    let parsed = {};
    try { parsed = body ? JSON.parse(body) : {}; } catch { /* ignore */ }

    if (req.url === '/api/chat') {
      lastChatBody = parsed;
      if (parsed.model === 'hang') return; // never answers, used for the abort test
      res.writeHead(200, { 'content-type': 'application/x-ndjson' });
      for (const part of ['Local ', 'answers ', 'fast.']) {
        res.write(JSON.stringify({ message: { content: part }, done: false }) + '\n');
      }
      res.end(JSON.stringify({ message: { content: '' }, done: true }) + '\n');
      return;
    }
    if (req.url === '/v1/chat/completions') {
      lastOpenAiBody = parsed;
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      for (const part of ['Hello ', 'world']) {
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: part } }] })}\n\n`);
      }
      res.end('data: [DONE]\n\n');
      return;
    }
    if (req.url === '/api/pull') {
      if (parsed.name === 'hang') return;
      if (parsed.name === 'bad-model') {
        res.writeHead(404, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'model not found' }));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/x-ndjson' });
      res.write(JSON.stringify({ status: 'pulling manifest' }) + '\n');
      res.write(JSON.stringify({ status: 'downloading', completed: 50, total: 100 }) + '\n');
      res.write(JSON.stringify({ status: 'downloading', completed: 100, total: 100 }) + '\n');
      res.end(JSON.stringify({ status: 'success' }) + '\n');
      return;
    }
    if (req.url === '/api/show') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ capabilities: parsed.model === 'plain' ? ['completion'] : ['completion', 'thinking'] }));
      return;
    }
    if (req.url === '/api/tags') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ models: [{ name: 'qwen3:4b' }, { name: 'gemma4:e2b' }] }));
      return;
    }
    if (req.url === '/v1/models') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: 'local-a' }] }));
      return;
    }
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('not found');
  });
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log('PASS', name);
  } catch (err) {
    failed++;
    console.log('FAIL', name, '-', err.message);
  }
}

const messages = [{ role: 'user', content: 'hi' }];

await test('Ollama stream collects deltas', async () => {
  const deltas = [];
  const text = await streamChat({
    provider: 'ollama',
    baseUrl: base,
    model: 'qwen3:4b',
    messages,
    onDelta: (d) => deltas.push(d),
  });
  assert.equal(text, 'Local answers fast.');
  assert.deepEqual(deltas, ['Local ', 'answers ', 'fast.']);
});

await test('Thinking capability is detected and think:false is sent only when asked', async () => {
  assert.equal(await supportsThinking({ baseUrl: base, model: 'qwen3.5:4b' }), true);
  assert.equal(await supportsThinking({ baseUrl: base, model: 'plain' }), false);
  await streamChat({ provider: 'ollama', baseUrl: base, model: 'qwen3.5:4b', messages, think: false });
  assert.equal(lastChatBody.think, false);
  await streamChat({ provider: 'ollama', baseUrl: base, model: 'plain', messages });
  assert.equal('think' in lastChatBody, false);
});

await test('OpenAI-compatible stream adds /v1 and parses SSE', async () => {
  const deltas = [];
  const text = await streamChat({
    provider: 'openai',
    baseUrl: base,
    model: 'local-a',
    messages,
    onDelta: (d) => deltas.push(d),
  });
  assert.equal(text, 'Hello world');
  assert.equal(deltas.length, 2);
});

await test('listModels works for both server types', async () => {
  const a = await listModels({ provider: 'ollama', baseUrl: base });
  assert.deepEqual(a, ['qwen3:4b', 'gemma4:e2b']);
  const b = await listModels({ provider: 'openai', baseUrl: base });
  assert.deepEqual(b, ['local-a']);
});

await test('HTTP error gives a clear message', async () => {
  await assert.rejects(
    () => streamChat({ provider: 'openai', baseUrl: `${base}/missing`, model: 'x', messages }),
    /Model request failed \(404\)/,
  );
});

await test('Abort stops the stream', async () => {
  const ctrl = new AbortController();
  setTimeout(() => ctrl.abort(), 60);
  await assert.rejects(
    () => streamChat({ provider: 'ollama', baseUrl: base, model: 'hang', messages, signal: ctrl.signal }),
    (err) => err.name === 'AbortError',
  );
});

await test('ATS finds matched and missing keywords', async () => {
  const resume =
    'SUMMARY Software engineer with 5 years of experience building web apps. ' +
    'SKILLS JavaScript, React, Node.js, SQL, AWS, Docker, Git. ' +
    'EXPERIENCE Built APIs that cut latency by 40% and served 2 million users. ' +
    'Led a team of 4 engineers and saved 12 hours per week. ' +
    'EDUCATION B.Tech Computer Science. ' +
    'PROJECTS Open source dashboard with 300 GitHub stars. ' +
    'Contact: me@example.com, +91 98765 43210.';
  const jd =
    'We need a software engineer with JavaScript, React, Node.js, SQL, AWS, Docker, Kubernetes and Terraform. ' +
    'Experience with Kubernetes and Terraform is required. Strong communication skills.';
  const r = analyzeAts(resume, jd);
  assert.ok(r.score >= 0 && r.score <= 100);
  assert.ok(r.matched.includes('react'));
  assert.ok(r.missing.includes('kubernetes'));
  assert.ok(r.missing.includes('terraform'));
  assert.equal(r.sections.skills, true);
  assert.equal(r.sections.experience, true);
  assert.ok(r.tips.length > 0);
});

await test('Prompt builders include resume, transcript and continuation', async () => {
  const profile = { resume: 'RESUME_MARKER', jd: 'JD_MARKER' };
  const ans = buildMessages('answer', { transcript: 'Tell me about a hard bug.' }, profile);
  assert.equal(ans.length, 2);
  assert.match(ans[1].content, /RESUME_MARKER/);
  assert.match(ans[1].content, /JD_MARKER/);
  assert.match(ans[1].content, /Tell me about a hard bug\./);

  const cont = buildMessages('continue', { transcript: 'Q', previousAnswer: 'PARTIAL_ANSWER' }, profile);
  assert.equal(cont.length, 4);
  assert.equal(cont[2].role, 'assistant');
  assert.equal(cont[2].content, 'PARTIAL_ANSWER');
  assert.match(cont[3].content, /Continue the answer/);

  const q = buildMessages('mock_question', { role: 'behavioural', asked: ['First question?'] }, profile);
  assert.match(q[1].content, /First question\?/);
  assert.match(q[1].content, /RESUME_MARKER/);

  const fb = buildMessages('mock_feedback', { role: 'technical', question: 'What is a heap?', answer: 'A tree.' }, profile);
  assert.match(fb[1].content, /What is a heap\?/);
  assert.match(fb[0].content, /Score: X\/10/);
  assert.match(fb[0].content, /Structure: X\/10/);
  assert.match(fb[0].content, /Clarity: X\/10/);
  assert.match(fb[0].content, /Impact: X\/10/);
  assert.match(fb[0].content, /Follow-up:/);

  const fu = buildMessages('mock_followup', { role: 'technical', question: 'What is a heap?', answer: 'A binary tree.' }, profile);
  assert.equal(fu.length, 2);
  assert.match(fu[0].content, /follow-up/i);
  assert.match(fu[1].content, /What is a heap\?/);
  assert.match(fu[1].content, /A binary tree\./);

  assert.throws(() => buildMessages('nope', {}, profile), /Unknown task/);
});

await test('Speech-to-text URL becomes a full endpoint', async () => {
  const full = 'http://127.0.0.1:8000/v1/audio/transcriptions';
  assert.equal(sttEndpoint('http://127.0.0.1:8000/v1'), full);
  assert.equal(sttEndpoint('127.0.0.1:8000/v1'), full);
  assert.equal(sttEndpoint('localhost:8000'), 'http://localhost:8000/v1/audio/transcriptions');
  assert.equal(sttEndpoint(' http://127.0.0.1:8000/ '), full);
  assert.equal(sttEndpoint('http://127.0.0.1:8000/v1/'), full);
  assert.equal(sttEndpoint(full), full);
  assert.equal(sttEndpoint('https://speech.example.com'), 'https://speech.example.com/v1/audio/transcriptions');
  assert.throws(() => sttEndpoint(''), /Settings first/);
  assert.throws(() => sttEndpoint('ftp://127.0.0.1'), /must start with http/);
  assert.throws(() => sttEndpoint('http://'), /not valid/);
});

await test('Local server helpers find local URLs and installed programs', async () => {
  assert.deepEqual(localEndpoint('http://127.0.0.1:8000/v1/audio/transcriptions'), { origin: 'http://127.0.0.1:8000', port: 8000 });
  assert.equal(localEndpoint('http://localhost:11434/api/version').port, 11434);
  assert.equal(localEndpoint('http://127.0.0.1/v1').port, 80);
  assert.equal(localEndpoint('https://speech.example.com/v1'), null);
  assert.equal(localEndpoint('not a url'), null);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ownora-svc-'));
  const ollamaExe = path.join(dir, 'local', 'Programs', 'Ollama', 'ollama.exe');
  const sttExe = path.join(dir, 'local', 'Programs', 'Python', 'Python312', 'Scripts', 'faster-whisper-server.exe');
  const binExe = path.join(dir, 'bin', 'ollama.exe');
  for (const p of [ollamaExe, sttExe, binExe]) {
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, '');
  }
  const env = { LOCALAPPDATA: path.join(dir, 'local'), PATH: '' };
  assert.equal(findOllamaExe(env, 'win32'), ollamaExe);
  assert.equal(findSttExe(env, 'win32'), sttExe);
  assert.equal(findOllamaExe({ PATH: path.join(dir, 'bin') }, 'win32'), binExe);
  // POSIX PATH lookup works for macOS and Linux too (non-existent path returns '').
  assert.equal(findOllamaExe({ PATH: '/nonexistent-ownora-bin' }, 'darwin'), '');
  assert.equal(findSttExe({ PATH: '/nonexistent-ownora-bin', HOME: path.join(dir, 'empty') }, 'linux'), '');
  fs.rmSync(dir, { recursive: true, force: true });
});

await test('Ownora starts a local server only when it is not running', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ownora-svc-'));
  const ollamaExe = path.join(dir, 'local', 'Programs', 'Ollama', 'ollama.exe');
  const sttExe = path.join(dir, 'local', 'Programs', 'Python', 'Python312', 'Scripts', 'faster-whisper-server.exe');
  for (const p of [ollamaExe, sttExe]) {
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, '');
  }
  const up = { ollama: false, stt: false };
  const spawned = [];
  const spawnImpl = (exe, args, opts) => {
    spawned.push({ exe, args, opts });
    return { on() {}, unref() {} };
  };
  const fetchImpl = async (url) => {
    if (url.includes('/api/version') && up.ollama) return { body: null };
    if (url.includes('/health') && up.stt) return { body: null };
    throw new Error('connect ECONNREFUSED');
  };
  const svc = createServices({
    env: { LOCALAPPDATA: path.join(dir, 'local'), PATH: '' },
    platform: 'win32',
    fetchImpl,
    spawnImpl,
    pollMs: 5,
    ollamaWaitMs: 300,
    sttWaitMs: 300,
  });

  // Not running: Ownora starts Ollama and waits until it answers.
  const pOllama = svc.ensureOllama('http://127.0.0.1:11434');
  up.ollama = true;
  assert.deepEqual(await pOllama, { ok: true, started: true });
  assert.equal(spawned.at(-1).exe, ollamaExe);
  assert.deepEqual(spawned.at(-1).args, ['serve']);
  assert.equal(spawned.at(-1).opts.env.OLLAMA_KEEP_ALIVE, '30m');
  assert.equal(spawned.at(-1).opts.detached, true);
  assert.equal(spawned.at(-1).opts.windowsHide, true);

  // Already running: no new process.
  const before = spawned.length;
  assert.deepEqual(await svc.ensureOllama('http://127.0.0.1:11434'), { ok: true, started: false });
  assert.equal(spawned.length, before);

  // Two quick speech requests start the server once.
  const a = svc.ensureStt('http://127.0.0.1:8000/v1/audio/transcriptions');
  const b = svc.ensureStt('http://127.0.0.1:8000/v1/audio/transcriptions');
  up.stt = true;
  assert.deepEqual(await a, { ok: true, started: true });
  assert.deepEqual(await b, { ok: true, started: true });
  assert.equal(spawned.length, before + 1);
  assert.equal(spawned.at(-1).exe, sttExe);
  assert.deepEqual(spawned.at(-1).args, ['base.en', '--host', '127.0.0.1', '--port', '8000']);
  assert.deepEqual(await svc.ensureStt('http://127.0.0.1:8000/v1/audio/transcriptions'), { ok: true, started: false });

  // Remote URLs are left alone.
  const n = spawned.length;
  assert.deepEqual(await svc.ensureOllama('https://api.example.com'), { ok: true, started: false, remote: true });
  assert.deepEqual(await svc.ensureStt('https://speech.example.com/v1/audio/transcriptions'), { ok: true, started: false, remote: true });
  assert.equal(spawned.length, n);

  // Not installed: a clear message, and no process is started.
  const missing = createServices({
    env: { LOCALAPPDATA: path.join(dir, 'empty'), PATH: '' },
    platform: 'win32',
    fetchImpl,
    spawnImpl,
    pollMs: 5,
    ollamaWaitMs: 50,
    sttWaitMs: 50,
  });
  up.ollama = false;
  up.stt = false;
  const noOllama = await missing.ensureOllama('http://127.0.0.1:11434');
  assert.equal(noOllama.ok, false);
  assert.match(noOllama.error, /Install Ollama/);
  const noStt = await missing.ensureStt('http://127.0.0.1:8000/v1/audio/transcriptions');
  assert.equal(noStt.ok, false);
  assert.match(noStt.error, /Install faster-whisper-server/);
  assert.equal(spawned.length, n);

  fs.rmSync(dir, { recursive: true, force: true });
});

await test('Store saves and loads JSON locally', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ownora-test-'));
  const file = path.join(dir, 'nested', 'data.json');
  saveJson(file, { a: 1 });
  assert.deepEqual(loadJson(file, null), { a: 1 });
  assert.deepEqual(loadJson(path.join(dir, 'missing.json'), []), []);
  fs.rmSync(dir, { recursive: true, force: true });
});

await test('setup module recommends models, install commands, detects hardware, and pulls NDJSON', async () => {
  const low = recommendModel(8, false);
  assert.equal(low.model, 'gemma4:e2b');
  assert.equal(low.candidates.length, 3);
  assert.ok(low.candidates.every((c) => c.model && c.size));

  const mid = recommendModel(16, false);
  assert.equal(mid.model, 'qwen3.5:4b');

  const modestGpu = recommendModel(8, true);
  assert.equal(modestGpu.model, 'qwen3.5:4b');

  const high = recommendModel(24, false);
  assert.equal(high.model, 'qwen3.5:9b');

  const strongGpu = recommendModel(16, true, { gpuName: 'NVIDIA RTX 4060', vramGB: 8 });
  assert.equal(strongGpu.model, 'qwen3.5:9b');

  assert.match(ollamaInstallCommand('win32').command, /winget/);
  assert.match(ollamaInstallCommand('darwin').command, /brew/);
  assert.match(ollamaInstallCommand('linux').command, /curl/);

  const hw = await detectHardware();
  assert.ok(hw.ramGB > 0);
  assert.ok(hw.cpuCount >= 1);
  assert.ok(typeof hw.cpuModel === 'string' && hw.cpuModel.length > 0);
  assert.ok(['gemma4:e2b', 'qwen3.5:4b', 'qwen3.5:9b'].includes(hw.recommendedModel));
  assert.equal(typeof hw.hasGpu, 'boolean');
  assert.equal(hw.candidates.length, 3);

  const progress = [];
  const res = await pullOllamaModel({
    baseUrl: base,
    model: 'qwen3.5:4b',
    onProgress: (p) => progress.push(p),
  });
  assert.deepEqual(res, { ok: true, model: 'qwen3.5:4b' });
  assert.ok(progress.some((p) => p.percent === 50));
  assert.ok(progress.some((p) => p.percent === 100 && p.status === 'success'));

  await assert.rejects(
    () => pullOllamaModel({ baseUrl: base, model: 'bad-model' }),
    /Model pull failed \(404\)/,
  );

  const ctrl = new AbortController();
  setTimeout(() => ctrl.abort(), 50);
  await assert.rejects(
    () => pullOllamaModel({ baseUrl: base, model: 'hang', signal: ctrl.signal }),
    (err) => err.name === 'AbortError',
  );
});

await test('fillers returns 3 tailored conversational openers quickly', async () => {
  const cases = [
    ['Tell me about a time you resolved a conflict with a teammate.', ''],
    ['Design a scalable distributed cache using Redis.', ''],
    ['Optimize this binary tree algorithm and state Big-O complexity.', ''],
    ['What is your expected salary and notice period?', ''],
    ['How do you stay organized?', ''],
    ['Any question here', 'coding'],
  ];
  const t0 = performance.now();
  for (const [q, role] of cases) {
    const res = getFillers(q, role);
    assert.ok(Array.isArray(res));
    assert.equal(res.length, 3);
    assert.ok(res.every((s) => typeof s === 'string' && s.length > 10));
  }
  const elapsed = performance.now() - t0;
  assert.ok(elapsed < 50, `Expected fast execution, got ${elapsed}ms`);
  // Ensure intents differ meaningfully
  assert.notDeepEqual(
    getFillers('Tell me about a time you failed.'),
    getFillers('Write a function to reverse a linked list.'),
  );
  assert.notDeepEqual(
    getFillers('What is your expected salary?'),
    getFillers('How would you scale a microservice architecture?'),
  );
});

await test('resume-import extracts TXT, MD, DOCX (zip), and PDF streams', async () => {
  const txtRes = extractResumeTextFromBuffer(Buffer.from('Jane Doe\r\nEngineer\r\n\r\n\r\nSkills'), 'resume.txt');
  assert.equal(txtRes.ok, true);
  assert.equal(txtRes.ext, '.txt');
  assert.equal(txtRes.text, 'Jane Doe\nEngineer\n\nSkills');

  const mdRes = extractResumeTextFromBuffer(Buffer.from('# John\nNode & React'), 'cv.md');
  assert.equal(mdRes.ok, true);
  assert.match(mdRes.text, /# John/);

  const xml =
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<w:document><w:body>' +
    '<w:p><w:r><w:t>Jane Doe</w:t></w:r><w:br/><w:r><w:t>R&amp;D Engineer &lt;Senior&gt;</w:t></w:r></w:p>' +
    '<w:p><w:r><w:t>Skills:</w:t></w:r><w:tab/><w:r><w:t>&quot;Node.js&quot; &apos;React&apos; &#x2014; AWS</w:t></w:r></w:p>' +
    '</w:body></w:document>';
  const docxBuf = buildMinimalZip({ 'word/document.xml': xml }, { deflate: true });
  const docxRes = extractResumeTextFromBuffer(docxBuf, 'jane.docx');
  assert.equal(docxRes.ok, true);
  assert.equal(docxRes.ext, '.docx');
  assert.match(docxRes.text, /Jane Doe\nR&D Engineer <Senior>/);
  assert.match(docxRes.text, /Skills:\t"Node\.js" 'React' — AWS/);

  const storedDocx = buildMinimalZip({ 'word/document.xml': '<w:p><w:t>Stored XML</w:t></w:p>' }, { deflate: false });
  assert.equal(extractResumeTextFromBuffer(storedDocx, 's.docx').text, 'Stored XML');

  const pdfStream = 'BT /F1 12 Tf 72 720 Td (Alice Smith) Tj T* [(Senior ) -200 (Engineer)] TJ T* (Node.js \\(LTS\\)) Tj ET';
  const pdfPlain = buildMinimalPdf(pdfStream, { flate: false });
  const pdfRes1 = extractResumeTextFromBuffer(pdfPlain, 'alice.pdf');
  assert.equal(pdfRes1.ok, true);
  assert.match(pdfRes1.text, /Alice Smith/);
  assert.match(pdfRes1.text, /Senior\s+Engineer/);
  assert.match(pdfRes1.text, /Node\.js \(LTS\)/);

  const pdfFlate = buildMinimalPdf(pdfStream, { flate: true });
  const pdfRes2 = extractResumeTextFromBuffer(pdfFlate, 'alice-flate.pdf');
  assert.equal(pdfRes2.ok, true);
  assert.match(pdfRes2.text, /Alice Smith/);

  const pdfEnc = buildMinimalPdf(pdfStream, { encrypted: true });
  const pdfEncRes = extractResumeTextFromBuffer(pdfEnc, 'secret.pdf');
  assert.equal(pdfEncRes.ok, false);
  assert.ok(pdfEncRes.warnings.length > 0);
  assert.match(pdfEncRes.warnings[0], /encrypted/i);

  const pdfEmpty = buildMinimalPdf('', { flate: false });
  const pdfEmptyRes = extractResumeTextFromBuffer(pdfEmpty, 'scan.pdf');
  assert.equal(pdfEmptyRes.ok, false);
  assert.ok(pdfEmptyRes.warnings.length > 0);
  assert.match(pdfEmptyRes.warnings[0], /scanned|readable/i);

  const badExt = extractResumeTextFromBuffer(Buffer.from('x'), 'photo.jpg');
  assert.equal(badExt.ok, false);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ownora-resume-'));
  const fPath = path.join(dir, 'sample.docx');
  fs.writeFileSync(fPath, docxBuf);
  const diskRes = await extractResumeText(fPath);
  assert.equal(diskRes.ok, true);
  assert.equal(diskRes.fileName, 'sample.docx');
  assert.match(diskRes.text, /Jane Doe/);
  fs.rmSync(dir, { recursive: true, force: true });
});

await test('vision module builds prompt and streams Ollama and OpenAI-compatible formats', async () => {
  const prompt = buildVisionPrompt('Use Python.');
  assert.match(prompt, /Problem summary/i);
  assert.match(prompt, /Complexity/i);
  assert.match(prompt, /Use Python\./);

  const ollamaDeltas = [];
  const ollamaText = await streamVisionChat({
    provider: 'ollama',
    baseUrl: base,
    model: 'qwen2.5vl:3b',
    imageBase64: 'data:image/png;base64,iVBORw0KGgo=',
    prompt: 'Solve it',
    onDelta: (d) => ollamaDeltas.push(d),
  });
  assert.equal(ollamaText, 'Local answers fast.');
  assert.deepEqual(ollamaDeltas, ['Local ', 'answers ', 'fast.']);
  assert.deepEqual(lastChatBody.messages[0].images, ['iVBORw0KGgo=']);

  const oaiDeltas = [];
  const oaiText = await streamVisionChat({
    provider: 'openai',
    baseUrl: base,
    model: 'vision-a',
    imageBase64: 'QUJD',
    mimeType: 'image/jpeg',
    prompt: 'Explain code',
    onDelta: (d) => oaiDeltas.push(d),
  });
  assert.equal(oaiText, 'Hello world');
  assert.equal(oaiDeltas.length, 2);
  const content = lastOpenAiBody.messages[0].content;
  assert.equal(content[0].type, 'text');
  assert.equal(content[1].type, 'image_url');
  assert.equal(content[1].image_url.url, 'data:image/jpeg;base64,QUJD');

  await assert.rejects(
    () => streamVisionChat({ provider: 'openai', baseUrl: `${base}/missing`, model: 'v', imageBase64: 'QUJD' }),
    /Vision request failed \(404\)/,
  );
});

await test('mock-v2 parses rubric and exports Markdown and RFC-4180 CSV', async () => {
  const fbText =
    'Score: 8/10\n' +
    '**Structure:** 7.5/10\n' +
    '- Clarity: 9/10\n' +
    'Impact: 12/10\n' +
    'Good: Clear story.\n' +
    'Follow-up: "How did you measure latency after launch?"';
  const rubric = parseFeedbackRubric(fbText);
  assert.deepEqual(rubric, {
    score: 8,
    structure: 7.5,
    clarity: 9,
    impact: 10,
    followUp: 'How did you measure latency after launch?',
  });
  assert.deepEqual(parseFeedbackRubric('no rubric here'), {
    score: null,
    structure: null,
    clarity: null,
    impact: null,
    followUp: '',
  });

  const sessions = [
    {
      id: 'm1',
      type: 'mock',
      title: 'Technical, "System" mock',
      date: '2026-01-15T10:30:00.000Z',
      turns: [
        {
          question: 'Explain caching, eviction policies.',
          answer: 'Use LRU\nwith Redis.',
          feedback: 'Score: 8/10\nStructure: 8/10\nClarity: 9/10\nImpact: 7/10\nFollow-up: What about stampedes?',
        },
      ],
    },
    {
      id: 'l1',
      type: 'live',
      title: 'Live answer',
      date: '2026-01-16T11:00:00.000Z',
      question: 'Tell me about yourself.',
      answer: 'I build reliable backend services.',
    },
  ];

  const md = formatSessionsMarkdown(sessions);
  assert.match(md, /# Ownora Interview Sessions/);
  assert.match(md, /## Technical, "System" mock/);
  assert.match(md, /Overall 8\/10/);
  assert.match(md, /Structure 8\/10/);
  assert.match(md, /## Live answer/);
  assert.match(md, /I build reliable backend services\./);

  const csv = formatSessionsCsv(sessions);
  const lines = csv.trimEnd().split('\r\n');
  assert.equal(lines[0], 'date,type,title,overall_score,structure,clarity,impact,question,answer,feedback');
  assert.match(csv, /"Technical, ""System"" mock"/);
  assert.match(csv, /"Explain caching, eviction policies\."/);
  assert.match(csv, /"Use LRU\nwith Redis\."/);
  assert.match(csv, /2026-01-16T11:00:00\.000Z,live,Live answer,,,,,Tell me about yourself\.,I build reliable backend services\.,/);
});

await test('career-match extracts HTML & Markdown roles and ranks against resume', async () => {
  assert.equal(normalizeCareerUrl('example.com/careers'), 'https://example.com/careers');
  assert.equal(normalizeCareerUrl('https://acme.io/jobs'), 'https://acme.io/jobs');
  assert.throws(() => normalizeCareerUrl(''), /Enter a company/);

  const html = `
    <html><body>
      <a href="/jobs/backend-node">Senior Backend Engineer - Node.js & SQL</a>
      <a href="/jobs/account-exec">Enterprise Account Executive</a>
      <a href="/about">About Us</a>
    </body></html>`;
  const htmlJobs = extractJobsFromHtml(html, 'https://acme.io/careers');
  assert.ok(htmlJobs.length >= 2);
  assert.ok(htmlJobs.some((j) => j.title.includes('Backend Engineer')));

  const md = '- [Frontend React Engineer](https://acme.io/jobs/frontend)\n- [Security Analyst](https://acme.io/jobs/sec)';
  const mdJobs = extractJobsFromMarkdown(md, 'https://acme.io/careers');
  assert.equal(mdJobs.length, 2);
  assert.equal(mdJobs[0].title, 'Frontend React Engineer');

  const fakeFetch = async () => ({
    ok: true,
    status: 200,
    text: async () => html,
  });
  const res = await matchCareerPage({
    url: 'https://acme.io/careers',
    resume: 'Software engineer skilled in Node.js, SQL, JavaScript, backend APIs and Docker.',
    fetchImpl: fakeFetch,
  });
  assert.equal(res.ok, true);
  assert.equal(res.source, 'direct');
  assert.ok(res.matches.length >= 1);
  assert.match(res.matches[0].title, /Backend Engineer/i);
});

await test('new career prompt builders include resume, JD, bullets and HR question', async () => {
  const profile = { resume: 'RESUME_X', jd: 'JD_Y' };
  const cl = buildMessages('cover_letter', {}, profile);
  assert.match(cl[1].content, /RESUME_X/);
  assert.match(cl[1].content, /JD_Y/);

  const dm = buildMessages('cold_dm', { kind: 'linkedin' }, profile);
  assert.match(dm[0].content, /LinkedIn DM/i);
  const ref = buildMessages('cold_dm', { kind: 'referral' }, profile);
  assert.match(ref[0].content, /referral request/i);

  const star = buildMessages('star_stories', {}, profile);
  assert.match(star[0].content, /STAR/i);
  assert.match(star[1].content, /RESUME_X/);

  const br = buildMessages('bullet_rewrite', { bullets: 'Worked on website.' }, profile);
  assert.match(br[1].content, /Worked on website\./);

  const sal = buildMessages('salary_coach', { question: 'What is your expected CTC?' }, profile);
  assert.match(sal[1].content, /expected CTC/i);
});

server.closeAllConnections?.();
server.close();
console.log(failed ? `\n${failed} test(s) failed` : '\nAll tests passed');
process.exit(failed ? 1 : 0);
