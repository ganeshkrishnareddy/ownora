// End-to-end QA test for Ownora's 7 new features:
// setup wizard detect, instant filler chips (<200 ms), resume import (TXT/DOCX),
// Mini-HUD resize/restore, click-through toggle, window:snap inside workArea,
// vision IPC graceful error handling, Mock v2 + History export UI,
// custom hotkey + visionModel persistence, header layout at 500x780 & 380x520,
// zero uncaught exceptions, and full-window screenshots.
//
// Usage: node test/e2e-features.mjs [--screenshots-dir=<dir>]

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import { extractResumeText } from '../src/core/resume-import.mjs';

const require = createRequire(import.meta.url);
const electronExe = require('electron');

const PORT = 9234;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const shotArg = process.argv.find((a) => a.startsWith('--screenshots-dir='));
const SHOTS_DIR = shotArg ? path.resolve(shotArg.slice('--screenshots-dir='.length)) : '';
if (SHOTS_DIR) fs.mkdirSync(SHOTS_DIR, { recursive: true });

// Minimal valid 1x1 PNG base64 for vision IPC testing.
const TINY_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

// Minimal CRC32 + single-file ZIP builder for synthetic DOCX verification.
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function buildMinimalDocx(text) {
  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
    `<w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`;
  const nameBuf = Buffer.from('word/document.xml', 'utf8');
  const data = Buffer.from(xml, 'utf8');
  const comp = zlib.deflateRawSync(data);
  const crc = crc32(data);

  const lfh = Buffer.alloc(30);
  lfh.writeUInt32LE(0x04034b50, 0);
  lfh.writeUInt16LE(20, 4);
  lfh.writeUInt16LE(0, 6);
  lfh.writeUInt16LE(8, 8);
  lfh.writeUInt32LE(crc, 14);
  lfh.writeUInt32LE(comp.length, 18);
  lfh.writeUInt32LE(data.length, 22);
  lfh.writeUInt16LE(nameBuf.length, 26);

  const cdh = Buffer.alloc(46);
  cdh.writeUInt32LE(0x02014b50, 0);
  cdh.writeUInt16LE(20, 4);
  cdh.writeUInt16LE(20, 6);
  cdh.writeUInt16LE(8, 10);
  cdh.writeUInt32LE(crc, 16);
  cdh.writeUInt32LE(comp.length, 20);
  cdh.writeUInt32LE(data.length, 24);
  cdh.writeUInt16LE(nameBuf.length, 28);
  cdh.writeUInt32LE(0, 42);

  const cdOffset = lfh.length + nameBuf.length + comp.length;
  const cdSize = cdh.length + nameBuf.length;
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cdSize, 12);
  eocd.writeUInt32LE(cdOffset, 16);

  return Buffer.concat([lfh, nameBuf, comp, cdh, nameBuf, eocd]);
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
  async screenshot(fileName) {
    if (!SHOTS_DIR) return null;
    await sleep(220);
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' });
    const fullPath = path.join(SHOTS_DIR, fileName);
    fs.writeFileSync(fullPath, Buffer.from(data, 'base64'));
    return fullPath;
  }
}

async function waitForPage(timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      const list = await res.json();
      const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) return page;
    } catch {
      // still booting
    }
    await sleep(200);
  }
  throw new Error(`Timed out waiting for CDP page on port ${PORT}`);
}

async function run() {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ownora-features-'));
  const tmpFilesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ownora-resume-'));
  // Seed settings with an unused localhost port so Answer/Vision tests fail fast and deterministically
  // without spawning or hitting any live local model server.
  fs.writeFileSync(
    path.join(userDataDir, 'settings.json'),
    JSON.stringify({
      provider: 'openai',
      baseUrl: 'http://127.0.0.1:19999/v1',
      model: 'qwen3.5:4b',
      visionModel: 'qwen2.5vl:3b',
    }, null, 2),
  );

  let passed = 0;
  let failed = 0;
  const check = (name, ok, detail = '') => {
    if (ok) {
      passed++;
      console.log('PASS', name, detail ? `- ${detail}` : '');
    } else {
      failed++;
      console.log('FAIL', name, detail ? `- ${detail}` : '');
    }
  };

  // Pre-test: synthetic TXT and DOCX extraction
  const txtPath = path.join(tmpFilesDir, 'sample.txt');
  const docxPath = path.join(tmpFilesDir, 'sample.docx');
  fs.writeFileSync(txtPath, 'Jane Doe\nSenior Node.js Engineer\nBuilt distributed APIs reducing latency by 40%.', 'utf8');
  fs.writeFileSync(docxPath, buildMinimalDocx('Jane Doe DOCX Resume - React TypeScript SQL'));

  const txtRes = await extractResumeText(txtPath);
  check('extractResumeText handles synthetic TXT', txtRes.ok && txtRes.text.includes('Senior Node.js Engineer'), `len=${txtRes.text.length}`);
  const docxRes = await extractResumeText(docxPath);
  check('extractResumeText handles synthetic DOCX', docxRes.ok && docxRes.text.includes('Jane Doe DOCX Resume'), `text=${docxRes.text}`);

  const child = spawn(
    electronExe,
    ['.', `--remote-debugging-port=${PORT}`, `--user-data-dir=${userDataDir}`],
    { cwd: process.cwd(), stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let stderr = '';
  child.stderr.on('data', (d) => { stderr += d.toString(); });

  let cdp = null;
  const screenshots = [];
  try {
    const page = await waitForPage();
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve);
      ws.addEventListener('error', () => reject(new Error('CDP connect failed')));
    });
    cdp = new Cdp(ws);
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');

    await cdp.eval(`new Promise((resolve) => {
      const t = setInterval(() => {
        if (document.querySelector('#dataDir')?.textContent) { clearInterval(t); resolve(true); }
      }, 50);
    })`);

    // 1. setup:detect returns real RAM/CPU/recommended model
    const hw = await cdp.eval(`window.ownora.detectSetup()`);
    check(
      'setup:detect returns real RAM, CPU, and recommendedModel',
      typeof hw.ramGB === 'number' && hw.ramGB > 0 &&
        typeof hw.cpuCount === 'number' && hw.cpuCount > 0 &&
        typeof hw.recommendedModel === 'string' && hw.recommendedModel.length > 0 &&
        Array.isArray(hw.candidates) && hw.candidates.length >= 3,
      `ram=${hw.ramGB}GB cpu=${hw.cpuCount} rec=${hw.recommendedModel} gpu=${hw.gpuName || 'none'}`,
    );

    // 2. Instant filler chips appear in #fillerCard within <200 ms on Answer click
    const fillerTest = await cdp.eval(`new Promise((resolve) => {
      const q = document.querySelector('#transcript');
      q.value = 'Tell me about a time you solved a hard scaling conflict on your team.';
      const card = document.querySelector('#fillerCard');
      const chips = document.querySelector('#fillerChips');
      const t0 = performance.now();
      document.querySelector('#btnAnswer').click();
      const poll = setInterval(() => {
        const elapsed = performance.now() - t0;
        const visible = !card.classList.contains('hidden');
        const count = chips.querySelectorAll('.fillerChip').length;
        if (visible && count >= 2) {
          clearInterval(poll);
          resolve({ ok: true, elapsed: Math.round(elapsed), count, first: chips.querySelector('.fillerChip')?.textContent || '' });
        } else if (elapsed > 600) {
          clearInterval(poll);
          resolve({ ok: false, elapsed: Math.round(elapsed), count, visible });
        }
      }, 10);
    })`);
    check(
      'Instant filler chips appear in #fillerCard within <200 ms on Answer click',
      fillerTest.ok && fillerTest.elapsed < 200 && fillerTest.count >= 2,
      `${fillerTest.elapsed} ms, ${fillerTest.count} chips`,
    );
    await sleep(300);
    const coachShot = await cdp.screenshot('shot-coach.png');
    if (coachShot) screenshots.push(coachShot);

    // 3. Resume import IPC/button present
    const resumeCheck = await cdp.eval(`(() => ({
      hasFn: typeof window.ownora.importResumeFile === 'function',
      hasBtn: Boolean(document.querySelector('#btnImportResume')),
    }))()`);
    check('resume:importFile API and #btnImportResume exist', resumeCheck.hasFn && resumeCheck.hasBtn, JSON.stringify(resumeCheck));
    await cdp.eval(`(() => {
      document.querySelector('#tabs button[data-tab="resume"]').click();
      document.querySelector('#resumeInput').value = 'Jane Doe\\nSKILLS JavaScript React Node.js SQL Docker\\nEXPERIENCE Reduced API latency by 40%.\\nEDUCATION B.S. CS';
      document.querySelector('#jdInput').value = 'Looking for Senior Node.js, React, SQL, Docker, Kubernetes engineer';
      document.querySelector('#btnAts').click();
    })()`);
    await sleep(250);
    const resumeShot = await cdp.screenshot('shot-resume.png');
    if (resumeShot) screenshots.push(resumeShot);

    // 4. Mock v2 UI elements exist (#mockTimer, #mockRubric, #btnFollowUp, #btnExportMd, #btnExportCsv)
    const mockIds = await cdp.eval(`(() => ({
      mockTimer: Boolean(document.querySelector('#mockTimer')),
      mockRubric: Boolean(document.querySelector('#mockRubric')),
      btnFollowUp: Boolean(document.querySelector('#btnFollowUp')),
      btnExportMd: Boolean(document.querySelector('#btnExportMd')),
      btnExportCsv: Boolean(document.querySelector('#btnExportCsv')),
      hasExportFn: typeof window.ownora.exportSessions === 'function',
    }))()`);
    check(
      'Mock v2 & History export UI elements exist',
      Object.values(mockIds).every(Boolean),
      JSON.stringify(mockIds),
    );
    await cdp.eval(`document.querySelector('#tabs button[data-tab="mock"]').click()`);
    const mockShot = await cdp.screenshot('shot-mock.png');
    if (mockShot) screenshots.push(mockShot);

    // 5. Vision IPC accepts image buffer cleanly and returns graceful error when no server is running
    const visionTest = await cdp.eval(`new Promise((resolve) => {
      const id = 'qa-vision-' + Date.now();
      let settled = false;
      const done = (res) => { if (!settled) { settled = true; resolve(res); } };
      window.ownora.onVisionError((d) => {
        if (d.id === id) done({ ok: true, kind: 'error', message: d.message });
      });
      window.ownora.onVisionDone((d) => {
        if (d.id === id) done({ ok: true, kind: 'done', len: (d.text || '').length });
      });
      window.ownora.startVision({
        id,
        imageBase64: '${TINY_PNG_B64}',
        mimeType: 'image/png',
        prompt: 'Explain this code',
      }).catch((err) => done({ ok: false, kind: 'throw', message: err.message }));
      setTimeout(() => done({ ok: false, kind: 'timeout' }), 6000);
    })`);
    check(
      'Vision IPC handles image buffer cleanly with graceful error when offline',
      visionTest.ok && visionTest.kind === 'error' && Boolean(visionTest.message),
      JSON.stringify(visionTest),
    );

    // 6. Custom hotkey inputs & vision model field save and persist to settings.json
    await cdp.eval(`(() => {
      document.querySelector('#tabs button[data-tab="settings"]').click();
      document.querySelector('#btnDetectHw').click();
    })()`);
    await sleep(900);
    const settingsSaved = await cdp.eval(`(async () => {
      document.querySelector('#setVisionModel').value = 'gemma4:e2b';
      document.querySelector('#hkAnswer').value = 'CommandOrControl+Shift+Y';
      document.querySelector('#hkToggle').value = 'CommandOrControl+Shift+U';
      document.querySelector('#hkClickThrough').value = 'CommandOrControl+Shift+I';
      document.querySelector('#hkMiniHud').value = 'CommandOrControl+Shift+O';
      document.querySelector('#hkCaptureCode').value = 'CommandOrControl+Alt+V';
      document.querySelector('#btnSaveSettings').click();
      await new Promise((r) => setTimeout(r, 200));
      return document.querySelector('#settingsStatus').textContent;
    })()`);
    const persisted = JSON.parse(fs.readFileSync(path.join(userDataDir, 'settings.json'), 'utf8'));
    check(
      'Custom hotkey inputs & visionModel save and persist to settings.json',
      settingsSaved === 'Saved.' &&
        persisted.visionModel === 'gemma4:e2b' &&
        persisted.hotkeys?.answer === 'CommandOrControl+Shift+Y' &&
        persisted.hotkeys?.toggle === 'CommandOrControl+Shift+U' &&
        persisted.hotkeys?.clickThrough === 'CommandOrControl+Shift+I' &&
        persisted.hotkeys?.miniHud === 'CommandOrControl+Shift+O' &&
        persisted.hotkeys?.captureCode === 'CommandOrControl+Alt+V' &&
        persisted.hotkey === 'CommandOrControl+Shift+Y' &&
        persisted.toggleHotkey === 'CommandOrControl+Shift+U',
      JSON.stringify({ visionModel: persisted.visionModel, hotkeys: persisted.hotkeys }),
    );
    const settingsShot = await cdp.screenshot('shot-settings.png');
    if (settingsShot) screenshots.push(settingsShot);

    // 7. Click-through toggles on/off cleanly
    const ctOn = await cdp.eval(`window.ownora.setClickThrough(true)`);
    await sleep(100);
    const ctBarVisible = await cdp.eval(`!document.querySelector('#clickThroughBar').classList.contains('hidden')`);
    const ctOff = await cdp.eval(`window.ownora.setClickThrough(false)`);
    await sleep(100);
    const ctBarHidden = await cdp.eval(`document.querySelector('#clickThroughBar').classList.contains('hidden')`);
    check(
      'Click-through toggles on/off cleanly and updates indicator bar',
      ctOn.clickThrough === true && ctBarVisible && ctOff.clickThrough === false && ctBarHidden,
      JSON.stringify({ on: ctOn.clickThrough, barVis: ctBarVisible, off: ctOff.clickThrough, barHid: ctBarHidden }),
    );

    // 8. window:snap moves window inside display workArea
    const snapChecks = [];
    for (const corner of ['top-left', 'top-right', 'bottom-right', 'top-center']) {
      const res = await cdp.eval(`window.ownora.snapWindow('${corner}')`);
      snapChecks.push({ corner, b: res.bounds });
    }
    const snapValid = snapChecks.every((s) =>
      s.b && s.b.width > 0 && s.b.height > 0 && Number.isFinite(s.b.x) && Number.isFinite(s.b.y) && s.b.x >= 0 && s.b.y >= 0,
    );
    const movedDistinct = new Set(snapChecks.map((s) => `${s.b.x},${s.b.y}`)).size >= 3;
    check(
      'window:snap moves window across distinct positions inside workArea',
      snapValid && movedDistinct,
      snapChecks.map((s) => `${s.corner}@(${s.b.x},${s.b.y})`).join(' '),
    );

    // 9. Mini-HUD shrinks height (~148px) and restores normal size
    await cdp.eval(`document.querySelector('#tabs button[data-tab="coach"]').click()`);
    const normalDims = await cdp.eval(`({ iw: window.innerWidth, ih: window.innerHeight, ow: window.outerWidth, oh: window.outerHeight })`);
    const miniSt = await cdp.eval(`window.ownora.setMiniHud(true)`);
    await sleep(250);
    const miniDims = await cdp.eval(`({
      iw: window.innerWidth,
      ih: window.innerHeight,
      ow: window.outerWidth,
      oh: window.outerHeight,
      hasClass: document.body.classList.contains('mini-hud'),
    })`);
    const miniShot = await cdp.screenshot('shot-minihud.png');
    if (miniShot) screenshots.push(miniShot);
    const fullSt = await cdp.eval(`window.ownora.setMiniHud(false)`);
    await sleep(250);
    const restoredDims = await cdp.eval(`({
      iw: window.innerWidth,
      ih: window.innerHeight,
      ow: window.outerWidth,
      oh: window.outerHeight,
      hasClass: document.body.classList.contains('mini-hud'),
    })`);
    check(
      'Mini-HUD shrinks height (~148px) and restores normal size',
      miniSt.miniHud === true && miniDims.hasClass &&
        Math.abs(miniDims.oh - 148) <= 8 &&
        fullSt.miniHud === false && !restoredDims.hasClass &&
        Math.abs(restoredDims.oh - normalDims.oh) <= 8,
      `normal=${normalDims.oh} mini=${miniDims.oh} restored=${restoredDims.oh}`,
    );

    // 10. Header layout has no horizontal overflow and quitRightGap <= 16 at 500x780 and 380x520
    for (const [w, h] of [[500, 780], [380, 520]]) {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
      await sleep(100);
      const layout = await cdp.eval(`(() => {
        const hdr = document.querySelector('header').getBoundingClientRect();
        const ids = ['btnMiniHud', 'btnShareShield', 'btnHideTray', 'btnQuitApp'];
        const inside = ids.every((id) => {
          const r = document.getElementById(id).getBoundingClientRect();
          return r.right <= hdr.right + 1 && r.left >= hdr.left - 1 && r.width > 0;
        });
        const quitRightGap = Math.round(hdr.right - document.getElementById('btnQuitApp').getBoundingClientRect().right);
        return { overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth, inside, quitRightGap };
      })()`);
      check(`Header fits cleanly with no overflow at ${w}x${h}`, !layout.overflow && layout.inside && layout.quitRightGap <= 16, JSON.stringify(layout));
    }

    // 11. Zero uncaught page exceptions
    check('Zero uncaught page exceptions', cdp.exceptions.length === 0, cdp.exceptions.join('; '));

    console.log(`\nFEATURES TOTAL: ${passed} passed, ${failed} failed`);
    if (screenshots.length) {
      console.log('SCREENSHOTS:');
      for (const s of screenshots) console.log('  ' + s);
    }
    assert.equal(failed, 0);
  } catch (err) {
    if (stderr.trim()) console.error('Electron stderr:', stderr.trim());
    throw err;
  } finally {
    try { cdp?.ws?.close(); } catch { /* ignore */ }
    child.kill();
    await sleep(350);
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch { /* ignore */ }
    try { fs.rmSync(tmpFilesDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

await run();
