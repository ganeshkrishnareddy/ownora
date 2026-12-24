// Ownora renderer. No Node access here. All model and file work goes through window.ownora (preload).

const $ = (id) => document.getElementById(id);

const DEFAULT_HOTKEYS = {
  answer: 'CommandOrControl+Shift+A',
  toggle: 'CommandOrControl+Shift+H',
  clickThrough: 'CommandOrControl+Shift+X',
  miniHud: 'CommandOrControl+Shift+M',
  captureCode: 'CommandOrControl+Alt+C',
};

const state = {
  settings: {},
  profile: { resume: '', jd: '' },
  dataDir: '',
  platform: '',
};

function switchTab(tabName) {
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === tabName));
  document.querySelectorAll('.tab').forEach((s) => s.classList.toggle('active', s.id === `tab-${tabName}`));
  if (tabName === 'history') renderHistory();
}

function formatHotkey(accel, isMac = false) {
  const mod = isMac ? '⌘' : 'Ctrl';
  return String(accel || '')
    .replace(/CommandOrControl/gi, mod)
    .replace(/CmdOrCtrl/gi, mod);
}

/* ---------- Tabs ---------- */

document.querySelectorAll('#tabs button').forEach((btn) => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});

/* ---------- Chat streaming bridge ---------- */

const pending = new Map();

window.ownora.onChunk(({ id, text }) => {
  const p = pending.get(id);
  if (!p) return;
  p.partial += text;
  if (p.onDelta) p.onDelta(text);
});

window.ownora.onDone(({ id, text }) => {
  const p = pending.get(id);
  if (!p) return;
  pending.delete(id);
  p.resolve(text || p.partial);
});

window.ownora.onError(({ id, message }) => {
  const p = pending.get(id);
  if (!p) return;
  pending.delete(id);
  if (message === 'Stopped') p.resolve(p.partial);
  else p.reject(new Error(message));
});

function ask(task, params, { onDelta } = {}) {
  return new Promise((resolve, reject) => {
    const id = crypto.randomUUID();
    pending.set(id, { onDelta, resolve, reject, partial: '', task });
    window.ownora.startChat({ id, task, params }).catch((err) => {
      const p = pending.get(id);
      if (p) {
        pending.delete(id);
        p.reject(err);
      }
    });
  });
}

function abortTask(task) {
  for (const [id, p] of pending) {
    if (p.task === task) window.ownora.abortChat(id);
  }
}

/* ---------- Vision streaming bridge ---------- */

const pendingVision = new Map();

window.ownora.onVisionChunk?.(({ id, text }) => {
  const p = pendingVision.get(id);
  if (!p) return;
  p.partial += text;
  if (p.onDelta) p.onDelta(text);
});

window.ownora.onVisionDone?.(({ id, text }) => {
  const p = pendingVision.get(id);
  if (!p) return;
  pendingVision.delete(id);
  p.resolve(text || p.partial);
});

window.ownora.onVisionError?.(({ id, message }) => {
  const p = pendingVision.get(id);
  if (!p) return;
  pendingVision.delete(id);
  if (message === 'Stopped') p.resolve(p.partial);
  else p.reject(new Error(message));
});

function askVision(payload, { onDelta } = {}) {
  return new Promise((resolve, reject) => {
    if (typeof window.ownora.startVision !== 'function') {
      reject(new Error('Vision analysis is not available in this build.'));
      return;
    }
    const id = crypto.randomUUID();
    pendingVision.set(id, { onDelta, resolve, reject, partial: '' });
    window.ownora.startVision({ id, ...payload }).catch((err) => {
      const p = pendingVision.get(id);
      if (p) {
        pendingVision.delete(id);
        p.reject(err);
      }
    });
  });
}

function abortAllVision() {
  for (const id of pendingVision.keys()) {
    try { window.ownora.abortVision?.(id); } catch { /* ignore */ }
  }
}

/* ---------- Instant fillers (local fallback + IPC) ---------- */

function localFallbackFillers(question = '') {
  const q = String(question || '').toLowerCase();
  if (/(tell me about a time|conflict|challenge|mistake|failed|lead|team|star|disagree)/.test(q)) {
    return [
      "Sure, a strong example comes to mind — let me set the context briefly.",
      "Great question. I faced a similar situation recently, so let me walk through what I did.",
      "Happy to share that — I'll focus on the goal, my specific actions, and the outcome.",
    ];
  }
  if (/(algorithm|time complexity|big o|leetcode|array|tree|graph|dp|dynamic|code|implement|function)/.test(q)) {
    return [
      "Let me restate the constraints quickly to make sure I'm solving the right problem.",
      "I'll start with the straightforward approach and then optimize the bottleneck.",
      "Good problem — my first instinct is to check edge cases and pick the right data structure.",
    ];
  }
  if (/(system design|architect|scale|latency|database|api|microservice|cache|distributed|how would you design)/.test(q)) {
    return [
      "Let's clarify the core requirements and expected scale before diving into the diagram.",
      "I'll start with the high-level components and then zoom into the main trade-offs.",
      "That's a classic trade-off — let me outline the simple path first, then how it scales.",
    ];
  }
  if (/(salary|compensation|notice|why us|why this|strength|weakness|leaving|expected|notice period)/.test(q)) {
    return [
      "That's a fair question — I want to be straightforward with you.",
      "I'm really drawn to this role because it lines up well with what I've been building.",
      "Sure, here's how I'm thinking about that right now.",
    ];
  }
  return [
    "Great question — let me give you the short version first, then add detail.",
    "Sure, let me take a second to structure my thoughts clearly.",
    "I'd be happy to walk through how I approach that.",
  ];
}

function renderFillers(lines) {
  const card = $('fillerCard');
  const box = $('fillerChips');
  const meta = $('fillerMeta');
  if (!card || !box) return;
  const list = Array.isArray(lines) ? lines.filter(Boolean).slice(0, 3) : [];
  if (!list.length) {
    card.classList.add('hidden');
    return;
  }
  box.textContent = '';
  list.forEach((line) => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'fillerChip';
    chip.textContent = line;
    chip.title = 'Click to copy this opener';
    chip.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(line);
        chip.classList.add('copied');
        const orig = meta.textContent;
        meta.textContent = 'Copied!';
        setTimeout(() => {
          chip.classList.remove('copied');
          meta.textContent = orig || 'Click to copy';
        }, 1100);
      } catch {
        meta.textContent = 'Select text to copy.';
      }
    });
    box.appendChild(chip);
  });
  card.classList.remove('hidden');
}

async function showInstantFillers(question) {
  // Show local fallback immediately (<5ms) if IPC isn't present or while IPC resolves.
  const fallback = localFallbackFillers(question);
  renderFillers(fallback);
  if (typeof window.ownora.getFillers === 'function') {
    try {
      const res = await window.ownora.getFillers({ question, role: 'general' });
      if (Array.isArray(res) && res.length) renderFillers(res);
    } catch {
      // Keep local fallback visible.
    }
  }
}

/* ---------- Setup banner (Coach) ---------- */

const bannerUi = {
  banner: $('setupBanner'),
  text: $('setupBannerText'),
  btnOpen: $('btnOpenSetup'),
  btnDismiss: $('btnDismissBanner'),
};

function showSetupBanner(message) {
  if (!bannerUi.banner) return;
  if (message) bannerUi.text.textContent = message;
  bannerUi.banner.classList.remove('hidden');
}

function hideSetupBanner() {
  bannerUi.banner?.classList.add('hidden');
}

bannerUi.btnOpen?.addEventListener('click', () => {
  switchTab('settings');
  $('setupWizardCard')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
});
bannerUi.btnDismiss?.addEventListener('click', hideSetupBanner);

/* ---------- Coach tab ---------- */

const coach = {
  busy: false,
  answer: '',
  pendingAuto: false,
  vision: null, // { imageBase64, mimeType, width, height, label }
};

const ui = {
  transcript: $('transcript'),
  answer: $('answer'),
  answerMeta: $('answerMeta'),
  btnAnswer: $('btnAnswer'),
  btnContinue: $('btnContinue'),
  btnCaptureCode: $('btnCaptureCode'),
  btnUploadImg: $('btnUploadImg'),
  imgInput: $('imgInput'),
  btnStop: $('btnStop'),
  btnCopy: $('btnCopy'),
  btnSaveLive: $('btnSaveLive'),
  btnTalk: $('btnTalk'),
  btnSysAudio: $('btnSysAudio'),
  talkStatus: $('talkStatus'),
  autoAnswer: $('autoAnswer'),
  sensitivity: $('sysSensitivity'),
  visionPreview: $('visionPreview'),
  visionThumb: $('visionThumb'),
  visionInfo: $('visionInfo'),
  btnAskVision: $('btnAskVision'),
  btnClearVision: $('btnClearVision'),
};

function setText(el, text, placeholder = false) {
  el.textContent = '';
  if (placeholder) {
    const span = document.createElement('span');
    span.className = 'placeholder';
    span.textContent = text;
    el.appendChild(span);
  } else {
    el.textContent = text;
  }
  el.scrollTop = el.scrollHeight;
}

function setCoachBusy(busy) {
  coach.busy = busy;
  ui.btnAnswer.disabled = busy;
  ui.btnContinue.disabled = busy;
  if (ui.btnAskVision) ui.btnAskVision.disabled = busy;
  if (ui.btnCaptureCode) ui.btnCaptureCode.disabled = busy;
  ui.btnStop.disabled = !busy;
}

function isConnError(msg) {
  return /(ECONNREFUSED|fetch failed|Cannot reach|connect|not running|404|model .* not found)/i.test(String(msg || ''));
}

async function runCoach(continuation) {
  if (coach.busy) return;
  coach.pendingAuto = false;
  const transcript = ui.transcript.value.trim();
  if (!continuation && !transcript && coach.vision) {
    return runVisionAnalysis();
  }
  if (!continuation && !transcript) {
    ui.answerMeta.textContent = 'Type or record the question first.';
    return;
  }
  if (continuation && !coach.answer) {
    ui.answerMeta.textContent = 'No answer to continue yet.';
    return;
  }

  const task = continuation ? 'continue' : 'answer';
  if (!continuation) {
    // Immediately display natural opening lines before the local LLM streams.
    showInstantFillers(transcript);
    coach.answer = '';
    setText(ui.answer, '', true);
  }
  setCoachBusy(true);
  ui.answerMeta.textContent = 'Thinking...';

  const started = performance.now();
  let firstMs = 0;
  try {
    const res = await ask(
      task,
      { transcript, previousAnswer: coach.answer },
      {
        onDelta: (t) => {
          if (!firstMs) {
            firstMs = Math.round(performance.now() - started);
            ui.answerMeta.textContent = `${firstMs} ms first word`;
          }
          coach.answer += t;
          setText(ui.answer, coach.answer);
        },
      },
    );
    if (!coach.answer) coach.answer = res || '';
    const total = Math.round(performance.now() - started);
    if (coach.answer) {
      setText(ui.answer, coach.answer);
      ui.answerMeta.textContent = `${firstMs || '—'} ms first word · ${total} ms total`;
    } else {
      setText(ui.answer, 'No answer text came back. Check the model in Settings.', true);
      ui.answerMeta.textContent = 'Empty answer';
    }
  } catch (err) {
    const msg = err.message || String(err);
    if (coach.answer) setText(ui.answer, coach.answer);
    ui.answerMeta.textContent = msg;
    if (isConnError(msg)) {
      showSetupBanner('Could not reach your local model server. Open Settings to run the Setup Wizard.');
    }
  } finally {
    setCoachBusy(false);
    if (coach.pendingAuto) {
      coach.pendingAuto = false;
      if (ui.autoAnswer.checked) runCoach(false);
    }
  }
}

function attachVisionImage({ imageBase64, mimeType = 'image/png', width, height, label = '' }, autoAnalyze = true) {
  const cleanB64 = String(imageBase64 || '').replace(/^data:[^;]+;base64,/, '');
  if (!cleanB64) return;
  coach.vision = { imageBase64: cleanB64, mimeType, width, height, label };
  if (ui.visionThumb) ui.visionThumb.src = `data:${mimeType};base64,${cleanB64}`;
  if (ui.visionInfo) {
    const dims = width && height ? ` · ${width}×${height}` : '';
    ui.visionInfo.textContent = `${label || 'Screenshot ready'}${dims}`;
  }
  ui.visionPreview?.classList.remove('hidden');
  if (autoAnalyze && !coach.busy) runVisionAnalysis();
}

function clearVisionImage() {
  coach.vision = null;
  if (ui.visionThumb) ui.visionThumb.removeAttribute('src');
  if (ui.imgInput) ui.imgInput.value = '';
  ui.visionPreview?.classList.add('hidden');
}

async function runVisionAnalysis() {
  if (coach.busy || !coach.vision) return;
  const prompt = ui.transcript.value.trim();
  showInstantFillers(prompt || 'code algorithm implement');
  coach.answer = '';
  setText(ui.answer, '', true);
  setCoachBusy(true);
  ui.answerMeta.textContent = 'Analyzing screenshot...';
  const started = performance.now();
  let firstMs = 0;
  try {
    const res = await askVision(
      {
        imageBase64: coach.vision.imageBase64,
        mimeType: coach.vision.mimeType || 'image/png',
        prompt,
        model: state.settings.visionModel || undefined,
      },
      {
        onDelta: (t) => {
          if (!firstMs) {
            firstMs = Math.round(performance.now() - started);
            ui.answerMeta.textContent = `${firstMs} ms first word (vision)`;
          }
          coach.answer += t;
          setText(ui.answer, coach.answer);
        },
      },
    );
    if (!coach.answer) coach.answer = res || '';
    const total = Math.round(performance.now() - started);
    if (coach.answer) {
      setText(ui.answer, coach.answer);
      ui.answerMeta.textContent = `${firstMs || '—'} ms first word · ${total} ms total (vision)`;
    } else {
      setText(ui.answer, 'No vision response came back. Check your Vision model in Settings.', true);
      ui.answerMeta.textContent = 'Empty vision answer';
    }
  } catch (err) {
    const msg = err.message || String(err);
    if (coach.answer) setText(ui.answer, coach.answer);
    ui.answerMeta.textContent = msg;
    if (isConnError(msg)) {
      showSetupBanner('Vision model server unavailable. Check your model & vision model in Settings.');
    }
  } finally {
    setCoachBusy(false);
  }
}

async function handleCaptureCode() {
  if (typeof window.ownora.captureRegion !== 'function') {
    ui.answerMeta.textContent = 'Screen capture is not available in this build.';
    return;
  }
  ui.answerMeta.textContent = 'Drag to select the coding problem (Esc to cancel)...';
  try {
    const res = await window.ownora.captureRegion();
    if (!res || res.canceled) {
      ui.answerMeta.textContent = 'Capture canceled.';
      return;
    }
    if (res.imageBase64) {
      attachVisionImage({
        imageBase64: res.imageBase64,
        mimeType: res.mimeType || 'image/png',
        width: res.width,
        height: res.height,
        label: 'Captured region',
      }, true);
    } else {
      ui.answerMeta.textContent = res.error || 'Could not capture screenshot.';
    }
  } catch (err) {
    ui.answerMeta.textContent = 'Capture error: ' + (err.message || err);
  }
}

async function handleImageFile(file) {
  if (!file || !file.type.startsWith('image/')) return;
  try {
    const base64 = await blobToBase64(file);
    attachVisionImage({
      imageBase64: base64,
      mimeType: file.type || 'image/png',
      label: file.name || 'Uploaded image',
    }, true);
  } catch (err) {
    ui.answerMeta.textContent = 'Could not read image: ' + (err.message || err);
  }
}

function requestAutoAnswer() {
  if (!ui.autoAnswer.checked) return;
  if (coach.busy) coach.pendingAuto = true;
  else runCoach(false);
}

function stopCoach() {
  abortTask('answer');
  abortTask('continue');
  abortAllVision();
}

ui.btnAnswer.addEventListener('click', () => runCoach(false));
ui.btnContinue.addEventListener('click', () => runCoach(true));
ui.btnStop.addEventListener('click', stopCoach);
ui.btnCaptureCode?.addEventListener('click', handleCaptureCode);
ui.btnUploadImg?.addEventListener('click', () => ui.imgInput?.click());
ui.imgInput?.addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  if (file) handleImageFile(file);
});
ui.btnAskVision?.addEventListener('click', () => runVisionAnalysis());
ui.btnClearVision?.addEventListener('click', clearVisionImage);

document.addEventListener('paste', (e) => {
  const coachActive = $('tab-coach')?.classList.contains('active');
  if (!coachActive) return;
  const items = e.clipboardData?.items;
  if (!items) return;
  for (const item of items) {
    if (item.type && item.type.startsWith('image/')) {
      const file = item.getAsFile();
      if (file) {
        e.preventDefault();
        handleImageFile(file);
        return;
      }
    }
  }
});

ui.btnCopy.addEventListener('click', async () => {
  if (!coach.answer) return;
  try {
    await navigator.clipboard.writeText(coach.answer);
    const old = ui.btnCopy.textContent;
    ui.btnCopy.textContent = 'Copied';
    setTimeout(() => { ui.btnCopy.textContent = old; }, 1200);
  } catch {
    ui.answerMeta.textContent = 'Copy failed. Select the text and press Ctrl+C.';
  }
});

ui.btnSaveLive.addEventListener('click', async () => {
  if (!coach.answer) return;
  await window.ownora.saveSession({
    type: 'live',
    title: coach.vision ? 'Coding screenshot' : 'Live answer',
    date: new Date().toISOString(),
    question: ui.transcript.value.trim(),
    answer: coach.answer,
  });
  ui.answerMeta.textContent = 'Saved to History.';
});

window.ownora.onHotkey(() => {
  if (!coach.busy) runCoach(false);
});

window.ownora.onCaptureCodeHotkey?.(() => {
  switchTab('coach');
  handleCaptureCode();
});

/* ---------- Recent captured questions ---------- */

const MAX_CAPTURED = 5;
const captured = []; // newest first
const capUi = { card: $('capturedCard'), list: $('capturedList') };

function appendTranscript(text) {
  const before = ui.transcript.value.trimEnd();
  const sep = before ? ' ' : '';
  const start = before.length + sep.length;
  ui.transcript.value = before + sep + text;
  return start;
}

function replaceTranscriptText(item, newText) {
  const old = item.text;
  if (!old) {
    item.start = newText ? appendTranscript(newText) : -1;
    item.text = newText;
    return;
  }
  if (newText === old) return;
  const t = ui.transcript.value;
  const at = t.slice(item.start, item.start + old.length) === old ? item.start : t.lastIndexOf(old);
  if (at < 0) {
    item.start = newText ? appendTranscript(newText) : -1;
    item.text = newText;
    return;
  }
  const delta = newText.length - old.length;
  ui.transcript.value = t.slice(0, at) + newText + t.slice(at + old.length);
  for (const other of captured) {
    if (other !== item && other.start > at) other.start += delta;
  }
  item.start = newText ? at : -1;
  item.text = newText;
}

function addCaptured(text, audioBase64, mime, source) {
  const item = {
    id: crypto.randomUUID(),
    text,
    start: text ? appendTranscript(text) : -1,
    audio: audioBase64,
    mime,
    source,
    note: '',
    editing: false,
    busy: false,
  };
  captured.unshift(item);
  while (captured.length > MAX_CAPTURED) captured.pop();
  renderCaptured();
  return item;
}

async function retryCaptured(item) {
  if (item.busy || !item.audio) return;
  item.busy = true;
  item.note = 'Reading the audio again...';
  renderCaptured();
  try {
    const res = await window.ownora.transcribe({ base64: item.audio, mime: item.mime });
    const text = String(res.text || '').trim();
    if (text) {
      replaceTranscriptText(item, text);
      item.note = '';
      item.busy = false;
      renderCaptured();
      requestAutoAnswer();
      return;
    }
    item.note = 'No speech recognized. Try again, or type the question with Fix.';
  } catch (err) {
    item.note = 'Could not read the audio: ' + (err.message || err);
  }
  item.busy = false;
  renderCaptured();
}

function renderCaptured() {
  capUi.card.classList.toggle('hidden', captured.length === 0);
  capUi.list.textContent = '';
  for (const item of captured) {
    const row = document.createElement('div');
    row.className = 'capItem';
    row.dataset.id = item.id;

    if (item.editing) {
      row.classList.add('edit');
      const ta = document.createElement('textarea');
      ta.rows = 2;
      ta.value = item.text;
      ta.placeholder = 'Type the question you heard.';
      const actions = document.createElement('div');
      actions.className = 'capActions';
      const save = document.createElement('button');
      save.className = 'ghost small';
      save.textContent = 'Save';
      const cancel = document.createElement('button');
      cancel.className = 'ghost small';
      cancel.textContent = 'Cancel';
      save.addEventListener('click', () => {
        const newText = ta.value.trim();
        item.editing = false;
        replaceTranscriptText(item, newText);
        item.note = newText ? '' : 'No text yet. Press Fix to add the question.';
        renderCaptured();
        if (newText) requestAutoAnswer();
      });
      cancel.addEventListener('click', () => {
        item.editing = false;
        renderCaptured();
      });
      actions.append(save, cancel);
      row.append(ta, actions);
      capUi.list.appendChild(row);
      ta.focus();
      ta.setSelectionRange(ta.value.length, ta.value.length);
      continue;
    }

    const text = document.createElement('div');
    text.className = 'capText' + (item.text ? '' : ' placeholder');
    text.textContent = item.text || item.note || 'No speech recognized.';
    if (item.text && item.note) {
      const note = document.createElement('div');
      note.className = 'hint';
      note.textContent = item.note;
      text.appendChild(note);
    }
    const actions = document.createElement('div');
    actions.className = 'capActions';
    const fix = document.createElement('button');
    fix.className = 'ghost small';
    fix.textContent = 'Fix';
    fix.title = 'Edit this question and update the transcript';
    fix.disabled = item.busy;
    fix.addEventListener('click', () => {
      item.editing = true;
      renderCaptured();
    });
    const again = document.createElement('button');
    again.className = 'ghost small';
    again.textContent = item.busy ? 'Reading...' : 'Try again';
    again.title = 'Send this audio to speech-to-text again';
    again.disabled = item.busy || !item.audio;
    again.addEventListener('click', () => retryCaptured(item));
    actions.append(fix, again);
    row.append(text, actions);
    capUi.list.appendChild(row);
  }
}

/* ---------- Mic to text (optional local speech-to-text server) ---------- */

let mic = null;

ui.btnTalk.addEventListener('click', async () => {
  if (mic) {
    stopMic();
    return;
  }
  if (!state.settings.sttUrl) {
    ui.talkStatus.textContent = 'Set your local speech-to-text URL in Settings first.';
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const recorder = new MediaRecorder(stream);
    const chunks = [];
    recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    recorder.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
      await transcribe(blob);
    };
    recorder.start();
    mic = { stream, recorder };
    ui.btnTalk.textContent = 'Stop mic';
    ui.talkStatus.textContent = 'Recording... click again to stop.';
  } catch (err) {
    ui.talkStatus.textContent = 'Mic error: ' + (err.message || err);
  }
});

function stopMic() {
  if (!mic) return;
  ui.talkStatus.textContent = 'Transcribing...';
  ui.btnTalk.textContent = 'Start mic';
  const rec = mic.recorder;
  mic = null;
  if (rec.state !== 'inactive') rec.stop();
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function transcribe(blob) {
  try {
    const mime = blob.type || 'audio/webm';
    const base64 = await blobToBase64(blob);
    const res = await window.ownora.transcribe({ base64, mime });
    const text = (res.text || '').trim();
    const item = addCaptured(text, base64, mime, 'mic');
    if (!text) {
      item.note = 'No speech recognized. Try again, or type the question with Fix.';
      renderCaptured();
      ui.talkStatus.textContent = 'No speech found.';
      return;
    }
    ui.talkStatus.textContent = 'Added to transcript.';
    requestAutoAnswer();
  } catch (err) {
    ui.talkStatus.textContent = 'Speech-to-text error: ' + (err.message || err);
  }
}

/* ---------- Call audio (system audio loopback) to transcript ---------- */

const SYS_SAMPLE_RATE = 16000;
const SYS_BLOCK = 2048; // 128 ms at 16 kHz
const SYS_PRE_MS = 400; // audio kept from just before speech starts
const SYS_SILENCE_MS = 800; // pause that ends a question
const SYS_MAX_MS = 12000; // longest piece sent at once

const SYS_SENSITIVITY = {
  low: { mult: 5, min: 0.012, max: 0.08, minSpeechMs: 900 },
  normal: { mult: 3.5, min: 0.006, max: 0.05, minSpeechMs: 700 },
  high: { mult: 2.2, min: 0.003, max: 0.03, minSpeechMs: 500 },
};

function sysSensitivity() {
  return SYS_SENSITIVITY[state.settings.sensitivity] || SYS_SENSITIVITY.normal;
}

const sys = {
  running: false,
  stream: null,
  ctx: null,
  source: null,
  proc: null,
  sink: null,
  noiseFloor: 0.003,
  preRoll: [],
  inSpeech: false,
  blocks: [],
  speechMs: 0,
  silenceMs: 0,
  queue: Promise.resolve(),
};

function rmsOf(block) {
  let sum = 0;
  for (let i = 0; i < block.length; i++) sum += block[i] * block[i];
  return Math.sqrt(sum / block.length);
}

function concatBlocks(blocks) {
  let len = 0;
  for (const b of blocks) len += b.length;
  const out = new Float32Array(len);
  let off = 0;
  for (const b of blocks) {
    out.set(b, off);
    off += b.length;
  }
  return out;
}

function encodeWav(samples, sampleRate) {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const writeStr = (off, s) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  let off = 44;
  for (let i = 0; i < samples.length; i++, off += 2) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(off, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Uint8Array(buffer);
}

function bytesToBase64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function resetSysSpeech() {
  sys.inSpeech = false;
  sys.blocks = [];
  sys.speechMs = 0;
  sys.silenceMs = 0;
  sys.preRoll = [];
}

function onSystemAudioBlock(block) {
  if (!sys.ctx) return;
  const blockMs = (block.length / sys.ctx.sampleRate) * 1000;
  const rms = rmsOf(block);
  const sens = sysSensitivity();
  const threshold = Math.max(sens.min, Math.min(sens.max, sys.noiseFloor * sens.mult));
  const speech = rms > threshold;
  if (!speech) sys.noiseFloor = sys.noiseFloor * 0.98 + rms * 0.02;

  if (!sys.inSpeech) {
    sys.preRoll.push(block);
    const maxPre = Math.max(1, Math.ceil(SYS_PRE_MS / blockMs));
    while (sys.preRoll.length > maxPre) sys.preRoll.shift();
    if (speech) {
      sys.inSpeech = true;
      sys.blocks = sys.preRoll.slice();
      sys.preRoll = [];
      sys.speechMs = sys.blocks.length * blockMs;
      sys.silenceMs = 0;
    }
    return;
  }

  sys.blocks.push(block);
  sys.speechMs = sys.blocks.length * blockMs;
  if (speech) sys.silenceMs = 0;
  else sys.silenceMs += blockMs;

  const voicedMs = sys.speechMs - sys.silenceMs;
  if ((sys.silenceMs >= SYS_SILENCE_MS && voicedMs >= sens.minSpeechMs) || sys.speechMs >= SYS_MAX_MS) {
    const drop = Math.floor(sys.silenceMs / blockMs);
    const keep = Math.max(1, sys.blocks.length - drop);
    const finalBlocks = sys.blocks.slice(0, keep);
    resetSysSpeech();
    finalizeSystemSpeech(finalBlocks);
  } else if (sys.silenceMs >= SYS_SILENCE_MS) {
    resetSysSpeech();
  }
}

function finalizeSystemSpeech(blocks) {
  const sampleRate = sys.ctx.sampleRate;
  const base64 = bytesToBase64(encodeWav(concatBlocks(blocks), sampleRate));
  sys.queue = sys.queue.then(async () => {
    if (!sys.running) return;
    try {
      ui.talkStatus.textContent = 'Transcribing question...';
      const res = await window.ownora.transcribe({ base64, mime: 'audio/wav' });
      if (!sys.running) return;
      const text = String(res.text || '').trim();
      const item = addCaptured(text, base64, 'audio/wav', 'call');
      if (text) {
        const short = text.length > 70 ? `${text.slice(0, 70)}...` : text;
        ui.talkStatus.textContent = `Heard: "${short}"`;
        requestAutoAnswer();
      } else {
        item.note = 'No speech recognized. Try again, or type the question with Fix.';
        renderCaptured();
        ui.talkStatus.textContent = 'Listening to call audio...';
      }
    } catch (err) {
      if (sys.running) ui.talkStatus.textContent = 'Speech-to-text error: ' + (err.message || err);
    }
  });
}

async function startSystemAudio() {
  if (sys.running) return;
  if (!state.settings.sttUrl) {
    ui.talkStatus.textContent = 'Set your local speech-to-text URL in Settings first.';
    return;
  }
  ui.talkStatus.textContent = 'Starting call audio capture...';
  let stream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      video: true,
    });
  } catch (err) {
    ui.talkStatus.textContent = 'Call audio error: ' + (err.message || err);
    return;
  }
  const audioTrack = stream.getAudioTracks()[0];
  if (!audioTrack) {
    stream.getTracks().forEach((t) => t.stop());
    ui.talkStatus.textContent = 'No system audio track. Call capture needs Windows and a sound output device.';
    return;
  }
  stream.getVideoTracks().forEach((t) => { t.enabled = false; });
  try {
    const ctx = new AudioContext({ sampleRate: SYS_SAMPLE_RATE });
    if (ctx.state === 'suspended') await ctx.resume();
    const source = ctx.createMediaStreamSource(new MediaStream([audioTrack]));
    const proc = ctx.createScriptProcessor(SYS_BLOCK, 1, 1);
    const sink = ctx.createGain();
    sink.gain.value = 0;
    proc.onaudioprocess = (e) => {
      if (!sys.running) return;
      onSystemAudioBlock(new Float32Array(e.inputBuffer.getChannelData(0)));
    };
    source.connect(proc);
    proc.connect(sink);
    sink.connect(ctx.destination);
    sys.running = true;
    sys.stream = stream;
    sys.ctx = ctx;
    sys.source = source;
    sys.proc = proc;
    sys.sink = sink;
    sys.noiseFloor = 0.003;
    resetSysSpeech();
    audioTrack.addEventListener('ended', () => stopSystemAudio('Call audio capture ended.'));
    ui.btnSysAudio.textContent = 'Stop call audio';
    ui.talkStatus.textContent = 'Listening to call audio...';
  } catch (err) {
    stream.getTracks().forEach((t) => t.stop());
    ui.talkStatus.textContent = 'Call audio error: ' + (err.message || err);
  }
}

function stopSystemAudio(message) {
  if (!sys.running) return;
  sys.running = false;
  try { if (sys.proc) { sys.proc.onaudioprocess = null; sys.proc.disconnect(); } } catch { /* ignore */ }
  try { if (sys.source) sys.source.disconnect(); } catch { /* ignore */ }
  try { if (sys.sink) sys.sink.disconnect(); } catch { /* ignore */ }
  try { if (sys.ctx) sys.ctx.close(); } catch { /* ignore */ }
  try { if (sys.stream) sys.stream.getTracks().forEach((t) => t.stop()); } catch { /* ignore */ }
  sys.ctx = null;
  sys.stream = null;
  sys.source = null;
  sys.proc = null;
  sys.sink = null;
  resetSysSpeech();
  ui.btnSysAudio.textContent = 'Listen to call audio';
  ui.talkStatus.textContent = message || 'Stopped listening.';
}

ui.btnSysAudio.addEventListener('click', () => {
  if (sys.running) stopSystemAudio();
  else startSystemAudio();
});

ui.sensitivity.addEventListener('change', async () => {
  state.settings = await window.ownora.saveSettings({ sensitivity: ui.sensitivity.value });
});

/* ---------- Resume tab ---------- */

const resumeUi = {
  resume: $('resumeInput'),
  jd: $('jdInput'),
  btnImport: $('btnImportResume'),
  btnAts: $('btnAts'),
  status: $('atsStatus'),
  result: $('atsResult'),
};

let saveTimer = null;
function queueProfileSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    state.profile = await window.ownora.saveProfile({
      resume: resumeUi.resume.value,
      jd: resumeUi.jd.value,
    });
  }, 500);
}
resumeUi.resume.addEventListener('input', queueProfileSave);
resumeUi.jd.addEventListener('input', queueProfileSave);

resumeUi.btnImport?.addEventListener('click', async () => {
  if (typeof window.ownora.importResumeFile !== 'function') {
    resumeUi.status.textContent = 'Resume file import is not available in this build.';
    return;
  }
  resumeUi.status.textContent = 'Opening file picker...';
  try {
    const res = await window.ownora.importResumeFile();
    if (!res || res.canceled) {
      resumeUi.status.textContent = '';
      return;
    }
    if (!res.ok) {
      resumeUi.status.textContent = res.error || (res.warnings?.join(' ') || 'Could not extract text from file.');
      return;
    }
    const text = String(res.text || '').trim();
    resumeUi.resume.value = text;
    state.profile = await window.ownora.saveProfile({ resume: text, jd: resumeUi.jd.value });
    const words = text ? text.split(/\s+/).length : 0;
    const warn = Array.isArray(res.warnings) && res.warnings.length ? ` · Warning: ${res.warnings.join(' ')}` : '';
    resumeUi.status.textContent = `Imported ${res.fileName || 'resume'} (${words} words)${warn}`;
  } catch (err) {
    resumeUi.status.textContent = 'Import error: ' + (err.message || err);
  }
});

resumeUi.btnAts.addEventListener('click', async () => {
  const resume = resumeUi.resume.value;
  const jd = resumeUi.jd.value;
  state.profile = await window.ownora.saveProfile({ resume, jd });
  resumeUi.status.textContent = 'Checking...';
  try {
    const r = await window.ownora.analyzeAts({ resume, jobDescription: jd });
    renderAts(r);
    resumeUi.status.textContent = '';
  } catch (err) {
    resumeUi.status.textContent = 'Error: ' + (err.message || err);
  }
});

function renderAts(r) {
  const box = resumeUi.result;
  box.textContent = '';

  const row = document.createElement('div');
  row.className = 'scoreRow';
  const score = document.createElement('div');
  score.className = `score ${r.score >= 75 ? 'good' : r.score < 50 ? 'low' : ''}`;
  score.textContent = String(r.score);
  const summary = document.createElement('div');
  const head = document.createElement('b');
  head.textContent = `ATS match score: ${r.score} / 100`;
  const sub = document.createElement('div');
  sub.className = 'hint';
  sub.textContent = `Keyword cover ${r.coverage}% · ${r.wordCount} words · ${r.numberCount} numbers/metrics`;
  summary.append(head, sub);
  row.append(score, summary);
  box.appendChild(row);

  if (r.missing.length) {
    const label = document.createElement('span');
    label.className = 'label';
    label.textContent = 'Missing keywords from the job post';
    const chips = document.createElement('div');
    chips.className = 'chips';
    r.missing.forEach((t) => {
      const c = document.createElement('span');
      c.className = 'chip miss';
      c.textContent = t;
      chips.appendChild(c);
    });
    box.append(label, chips);
  }

  if (r.matched.length) {
    const label = document.createElement('span');
    label.className = 'label';
    label.textContent = 'Keywords you already match';
    const chips = document.createElement('div');
    chips.className = 'chips';
    r.matched.slice(0, 16).forEach((t) => {
      const c = document.createElement('span');
      c.className = 'chip ok';
      c.textContent = t;
      chips.appendChild(c);
    });
    box.append(label, chips);
  }

  const secLabel = document.createElement('span');
  secLabel.className = 'label';
  secLabel.textContent = 'Resume sections';
  const list = document.createElement('ul');
  list.className = 'checklist';
  const names = { summary: 'Summary', experience: 'Experience', skills: 'Skills', education: 'Education', projects: 'Projects' };
  Object.entries(names).forEach(([key, name]) => {
    const li = document.createElement('li');
    li.className = r.sections[key] ? 'yes' : 'no';
    li.textContent = `${r.sections[key] ? '✔' : '✖'} ${name}`;
    list.appendChild(li);
  });
  box.append(secLabel, list);

  const tipLabel = document.createElement('span');
  tipLabel.className = 'label';
  tipLabel.textContent = 'Tips';
  const tips = document.createElement('ul');
  tips.className = 'tips';
  r.tips.forEach((t) => {
    const li = document.createElement('li');
    li.textContent = t;
    tips.appendChild(li);
  });
  box.append(tipLabel, tips);
}

/* ---------- Mock interview tab ---------- */

const ROLE_NAMES = {
  behavioural: 'Behavioural',
  technical: 'Technical',
  coding: 'Coding',
  case: 'Case study',
  hr: 'HR / screening',
};

const mockUi = {
  role: $('mockRole'),
  btnStart: $('btnStartMock'),
  btnEnd: $('btnEndMock'),
  timer: $('mockTimer'),
  question: $('mockQuestion'),
  btnReplay: $('btnReplay'),
  btnMic: $('btnMockMic'),
  answer: $('mockAnswer'),
  btnSend: $('btnSendAnswer'),
  btnFollowUp: $('btnFollowUp'),
  status: $('mockStatus'),
  rubricCard: $('mockRubric'),
  rubricBars: $('mockRubricBars'),
  feedback: $('mockFeedback'),
  summary: $('mockSummary'),
  score: $('mockScore'),
};

const mock = {
  active: false,
  busy: false,
  role: 'behavioural',
  question: '',
  lastQuestion: '',
  lastAnswer: '',
  questions: [],
  turns: [],
  scores: [],
  timerId: null,
  timerStartedAt: 0,
};

function formatDuration(sec) {
  const s = Math.max(0, Math.floor(sec));
  const mm = String(Math.floor(s / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

function startMockTimer() {
  stopMockTimer();
  mock.timerStartedAt = Date.now();
  if (mockUi.timer) mockUi.timer.textContent = '00:00';
  mock.timerId = setInterval(() => {
    if (!mockUi.timer) return;
    const elapsed = (Date.now() - mock.timerStartedAt) / 1000;
    mockUi.timer.textContent = formatDuration(elapsed);
  }, 1000);
}

function stopMockTimer() {
  if (mock.timerId) {
    clearInterval(mock.timerId);
    mock.timerId = null;
  }
}

function parseRubricFromFeedback(text) {
  const grab = (re) => {
    const m = String(text || '').match(re);
    if (!m) return null;
    const n = Number(m[1]);
    return Number.isFinite(n) ? Math.max(0, Math.min(10, n)) : null;
  };
  return {
    score: grab(/Score\s*\*{0,2}:\s*\*{0,2}\s*(\d+(?:\.\d+)?)\s*\/\s*10/i),
    structure: grab(/Structure\s*\*{0,2}:\s*\*{0,2}\s*(\d+(?:\.\d+)?)\s*\/\s*10/i),
    clarity: grab(/Clarity\s*\*{0,2}:\s*\*{0,2}\s*(\d+(?:\.\d+)?)\s*\/\s*10/i),
    impact: grab(/Impact\s*\*{0,2}:\s*\*{0,2}\s*(\d+(?:\.\d+)?)\s*\/\s*10/i),
  };
}

function renderRubric(rubric) {
  if (!mockUi.rubricCard || !mockUi.rubricBars) return;
  const items = [
    ['Overall', rubric.score],
    ['Structure', rubric.structure],
    ['Clarity', rubric.clarity],
    ['Impact', rubric.impact],
  ];
  const hasAny = items.some(([, v]) => v !== null);
  mockUi.rubricCard.classList.toggle('hidden', !hasAny);
  if (!hasAny) return;
  mockUi.rubricBars.textContent = '';
  for (const [label, val] of items) {
    const cell = document.createElement('div');
    cell.className = 'rubricItem';
    const head = document.createElement('div');
    head.className = 'rubricHead';
    const nameEl = document.createElement('span');
    nameEl.textContent = label;
    const valEl = document.createElement('b');
    valEl.textContent = val !== null ? `${val}/10` : '—';
    head.append(nameEl, valEl);
    const track = document.createElement('div');
    track.className = 'rubricTrack';
    const fill = document.createElement('div');
    fill.className = 'rubricFill' + (val !== null && val < 5 ? ' low' : '');
    fill.style.width = val !== null ? `${Math.round((val / 10) * 100)}%` : '0%';
    track.appendChild(fill);
    cell.append(head, track);
    mockUi.rubricBars.appendChild(cell);
  }
}

function speak(text) {
  try {
    if (!('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = 'en-US';
    utter.rate = 1.02;
    window.speechSynthesis.speak(utter);
  } catch {
    // Voice is optional.
  }
}

function updateMockScore() {
  const n = mock.scores.length;
  if (!n) {
    mockUi.score.textContent = '';
    return;
  }
  const avg = mock.scores.reduce((a, b) => a + b, 0) / n;
  mockUi.score.textContent = `Avg ${avg.toFixed(1)}/10 over ${n} answer${n > 1 ? 's' : ''}`;
}

async function nextQuestion() {
  mock.busy = true;
  mockUi.status.textContent = 'Interviewer is thinking...';
  setText(mockUi.question, 'Interviewer is thinking...', true);
  stopMockTimer();
  try {
    const raw = await ask('mock_question', { role: mock.role, asked: mock.questions });
    const text = String(raw || '').replace(/^["'\s]+|["'\s]+$/g, '').trim();
    if (!mock.active) return;
    mock.question = text;
    mock.questions.push(text);
    setText(mockUi.question, `Q${mock.questions.length}. ${text}`);
    mockUi.btnReplay.hidden = false;
    mockUi.answer.value = '';
    mockUi.answer.disabled = false;
    mockUi.btnSend.disabled = false;
    mockUi.status.textContent = '';
    mockUi.answer.focus();
    startMockTimer();
    speak(text);
  } catch (err) {
    if (!mock.active) return;
    setText(mockUi.question, 'Could not load the question: ' + (err.message || err));
    mockUi.status.textContent = 'Check Settings: model server, URL, and model name.';
  } finally {
    mock.busy = false;
  }
}

mockUi.btnStart.addEventListener('click', async () => {
  if (mock.active) return;
  mock.active = true;
  mock.busy = false;
  mock.role = mockUi.role.value;
  mock.question = '';
  mock.lastQuestion = '';
  mock.lastAnswer = '';
  mock.questions = [];
  mock.turns = [];
  mock.scores = [];
  mockUi.btnStart.disabled = true;
  mockUi.btnEnd.disabled = false;
  mockUi.btnSend.disabled = true;
  if (mockUi.btnFollowUp) mockUi.btnFollowUp.disabled = true;
  mockUi.answer.disabled = true;
  mockUi.btnReplay.hidden = true;
  if (mockUi.timer) mockUi.timer.textContent = '00:00';
  mockUi.rubricCard?.classList.add('hidden');
  setText(mockUi.feedback, 'Score, what worked, what to fix, and a stronger answer appear here.', true);
  mockUi.summary.textContent = '';
  mockUi.score.textContent = '';
  if (!state.profile.resume) mockUi.status.textContent = 'Tip: add your resume in the Resume tab for better questions.';
  await nextQuestion();
});

mockUi.btnReplay.addEventListener('click', () => {
  if (mock.question) speak(mock.question);
});

mockUi.btnFollowUp?.addEventListener('click', async () => {
  if (!mock.active || mock.busy || !mock.lastAnswer) return;
  mock.busy = true;
  stopMockTimer();
  mockUi.btnFollowUp.disabled = true;
  mockUi.btnSend.disabled = true;
  mockUi.status.textContent = 'Preparing follow-up question...';
  try {
    const raw = await ask('mock_followup', {
      role: mock.role,
      question: mock.lastQuestion,
      answer: mock.lastAnswer,
    });
    const text = String(raw || '').replace(/^["'\s]+|["'\s]+$/g, '').trim();
    if (!mock.active) return;
    if (text) {
      mock.question = text;
      mock.questions.push(text);
      setText(mockUi.question, `Follow-up. ${text}`);
      mockUi.btnReplay.hidden = false;
      mockUi.answer.value = '';
      mockUi.answer.disabled = false;
      mockUi.btnSend.disabled = false;
      mockUi.answer.focus();
      startMockTimer();
      speak(text);
    }
    mockUi.status.textContent = '';
  } catch (err) {
    if (mock.active) mockUi.status.textContent = 'Follow-up error: ' + (err.message || err);
  } finally {
    mock.busy = false;
    if (mock.active && mock.lastAnswer) mockUi.btnFollowUp.disabled = false;
    if (mock.active) mockUi.btnSend.disabled = false;
  }
});

mockUi.btnSend.addEventListener('click', async () => {
  cancelMockRecording();
  const answer = mockUi.answer.value.trim();
  if (!answer || mock.busy || !mock.active) return;
  mock.busy = true;
  stopMockTimer();
  mockUi.btnSend.disabled = true;
  if (mockUi.btnFollowUp) mockUi.btnFollowUp.disabled = true;
  mockUi.status.textContent = 'Checking your answer...';
  let feedback = '';
  const answeredQuestion = mock.question;
  setText(mockUi.feedback, '', false);
  try {
    const res = await ask(
      'mock_feedback',
      { role: mock.role, question: answeredQuestion, answer },
      {
        onDelta: (t) => {
          feedback += t;
          setText(mockUi.feedback, feedback);
          mockUi.feedback.parentElement.scrollTop = mockUi.feedback.parentElement.scrollHeight;
        },
      },
    );
    if (res) feedback = res;
    if (!mock.active) return;
    setText(mockUi.feedback, feedback || '(no feedback)');
    const rubric = parseRubricFromFeedback(feedback);
    renderRubric(rubric);
    mock.lastQuestion = answeredQuestion;
    mock.lastAnswer = answer;
    mock.turns.push({ question: answeredQuestion, answer, feedback, rubric });
    if (rubric.score !== null) mock.scores.push(rubric.score);
    updateMockScore();
    if (mockUi.btnFollowUp) mockUi.btnFollowUp.disabled = false;
    mock.busy = false;
    await nextQuestion();
  } catch (err) {
    if (!mock.active) return;
    mockUi.feedback.textContent = 'Feedback error: ' + (err.message || err);
    mock.busy = false;
    mockUi.btnSend.disabled = false;
  } finally {
    if (mock.active) mockUi.status.textContent = '';
  }
});

mockUi.btnEnd.addEventListener('click', async () => {
  cancelMockRecording();
  if (!mock.active) return;
  mock.active = false;
  mock.busy = false;
  stopMockTimer();
  abortTask('mock_question');
  abortTask('mock_feedback');
  abortTask('mock_followup');
  mockUi.btnStart.disabled = false;
  mockUi.btnEnd.disabled = true;
  mockUi.btnSend.disabled = true;
  if (mockUi.btnFollowUp) mockUi.btnFollowUp.disabled = true;
  mockUi.answer.disabled = true;
  try { window.speechSynthesis.cancel(); } catch { /* optional */ }
  const avg = mock.scores.length
    ? (mock.scores.reduce((a, b) => a + b, 0) / mock.scores.length).toFixed(1)
    : '—';
  const parts = [`Session ended. Answers: ${mock.turns.length}.`];
  if (avg !== '—') parts.push(`Average score: ${avg}/10.`);
  mockUi.summary.textContent = parts.join(' ');
  mockUi.status.textContent = mock.turns.length ? 'Saved to History.' : '';
  if (mock.turns.length) {
    await window.ownora.saveSession({
      type: 'mock',
      title: `${ROLE_NAMES[mock.role] || mock.role} mock`,
      date: new Date().toISOString(),
      score: avg,
      summary: mockUi.summary.textContent,
      turns: mock.turns,
    });
  }
});

/* ---------- History tab ---------- */

const historyUi = {
  list: $('historyList'),
  detail: $('historyDetail'),
  btnExportMd: $('btnExportMd'),
  btnExportCsv: $('btnExportCsv'),
  status: $('historyStatus'),
};

async function exportSessions(format, sessionId) {
  if (typeof window.ownora.exportSessions !== 'function') {
    historyUi.status.textContent = 'Export is not available in this build.';
    return;
  }
  try {
    const res = await window.ownora.exportSessions(sessionId ? { format, sessionId } : { format });
    if (!res || res.canceled) {
      historyUi.status.textContent = '';
      return;
    }
    if (res.ok) historyUi.status.textContent = `Exported to ${res.filePath || format.toUpperCase()}.`;
    else historyUi.status.textContent = res.error || 'Export failed.';
  } catch (err) {
    historyUi.status.textContent = 'Export error: ' + (err.message || err);
  }
}

historyUi.btnExportMd?.addEventListener('click', () => exportSessions('md'));
historyUi.btnExportCsv?.addEventListener('click', () => exportSessions('csv'));

async function renderHistory() {
  const list = historyUi.list;
  const detail = historyUi.detail;
  list.textContent = '';
  detail.classList.add('hidden');
  detail.textContent = '';
  const items = await window.ownora.listSessions();
  if (!items.length) {
    const p = document.createElement('p');
    p.className = 'hint';
    p.textContent = 'No saved sessions yet. Finish a mock interview, or press Save on a live answer.';
    list.appendChild(p);
    return;
  }
  items.forEach((s) => {
    const row = document.createElement('div');
    row.className = 'item';
    const info = document.createElement('div');
    const title = document.createElement('b');
    title.textContent = s.title || s.type || 'Session';
    const when = document.createElement('small');
    const score = s.score && s.score !== '—' ? ` · score ${s.score}/10` : '';
    when.textContent = `${new Date(s.date).toLocaleString()}${score}`;
    info.append(title, document.createElement('br'), when);
    const del = document.createElement('button');
    del.className = 'ghost small';
    del.textContent = 'Delete';
    del.addEventListener('click', async (e) => {
      e.stopPropagation();
      await window.ownora.deleteSession(s.id);
      renderHistory();
    });
    row.append(info, del);
    row.addEventListener('click', () => showDetail(s));
    list.appendChild(row);
  });
}

function showDetail(s) {
  const box = historyUi.detail;
  box.textContent = '';
  box.classList.remove('hidden');

  const top = document.createElement('div');
  top.className = 'row between wrap';
  const head = document.createElement('b');
  head.textContent = s.title || s.type || 'Session';
  const actions = document.createElement('div');
  actions.className = 'row nowrap';
  const exMd = document.createElement('button');
  exMd.className = 'ghost small';
  exMd.type = 'button';
  exMd.textContent = 'Export MD';
  exMd.addEventListener('click', () => exportSessions('md', s.id));
  const exCsv = document.createElement('button');
  exCsv.className = 'ghost small';
  exCsv.type = 'button';
  exCsv.textContent = 'Export CSV';
  exCsv.addEventListener('click', () => exportSessions('csv', s.id));
  actions.append(exMd, exCsv);
  top.append(head, actions);
  box.appendChild(top);

  const body = document.createElement('div');
  body.className = 'answer';
  if (Array.isArray(s.turns)) {
    body.textContent = s.turns
      .map((t, i) => `Q${i + 1}: ${t.question}\nYour answer: ${t.answer}\nFeedback:\n${t.feedback}`)
      .join('\n\n');
  } else {
    body.textContent = `Question: ${s.question || ''}\n\nAnswer:\n${s.answer || ''}`;
  }
  box.appendChild(body);
}

/* ---------- Settings tab & Setup wizard ---------- */

const setUi = {
  provider: $('setProvider'),
  baseUrl: $('setBaseUrl'),
  model: $('setModel'),
  visionModel: $('setVisionModel'),
  sttUrl: $('setSttUrl'),
  sttModel: $('setSttModel'),
  thinking: $('setThinking'),
  contentProtection: $('setContentProtection'),
  contentProtectionNote: $('contentProtectionNote'),
  hideTaskbar: $('setHideTaskbar'),
  hideTaskbarNote: $('hideTaskbarNote'),
  alwaysOnTop: $('setAlwaysOnTop'),
  opacity: $('setOpacity'),
  opacityValue: $('opacityValue'),
  privacySummary: $('privacySummary'),
  miniHud: $('btnMiniHud'),
  shareShield: $('btnShareShield'),
  btnHideTray: $('btnHideTray'),
  btnQuitApp: $('btnQuitApp'),
  clickThroughBar: $('clickThroughBar'),
  clickThroughText: $('clickThroughText'),
  maxTokens: $('setMaxTokens'),
  temp: $('setTemp'),
  hkAnswer: $('hkAnswer'),
  hkToggle: $('hkToggle'),
  hkClickThrough: $('hkClickThrough'),
  hkMiniHud: $('hkMiniHud'),
  hkCaptureCode: $('hkCaptureCode'),
  btnSave: $('btnSaveSettings'),
  btnList: $('btnListModels'),
  status: $('settingsStatus'),
  modelList: $('modelList'),
  dataDir: $('dataDir'),
};

const setupUi = {
  btnDetect: $('btnDetectHw'),
  hwInfo: $('setupHwInfo'),
  btnInstall: $('btnInstallOllama'),
  btnInstallWhisper: $('btnInstallWhisper'),
  modelSelect: $('setupModelSelect'),
  btnPull: $('btnPullModel'),
  btnAbort: $('btnAbortPull'),
  progressWrap: $('setupProgress'),
  progressBar: $('setupProgressBar'),
  progressText: $('setupProgressText'),
  status: $('setupStatus'),
};

function setSetupProgress(percent, label) {
  if (!setupUi.progressWrap) return;
  const pct = Math.max(0, Math.min(100, Math.round(Number(percent) || 0)));
  setupUi.progressWrap.classList.remove('hidden');
  setupUi.progressWrap.setAttribute('aria-valuenow', String(pct));
  if (setupUi.progressBar) setupUi.progressBar.style.width = `${pct}%`;
  if (setupUi.progressText) setupUi.progressText.textContent = label || `${pct}%`;
}

setupUi.btnDetect?.addEventListener('click', async () => {
  if (typeof window.ownora.detectSetup !== 'function') {
    setupUi.status.textContent = 'Hardware detection is not available in this build.';
    return;
  }
  setupUi.status.textContent = 'Detecting hardware and checking Ollama...';
  try {
    const info = await window.ownora.detectSetup();
    const modelList = Array.isArray(info.models)
      ? info.models
      : (Array.isArray(info.installedModels) ? info.installedModels : []);
    const lines = [
      `RAM: ${info.ramGB ?? '?'} GB · CPU: ${info.cpuCount ?? '?'} cores (${info.cpuModel || 'unknown'})`,
      `GPU: ${info.gpuName || (info.hasGpu ? 'Detected' : 'None / integrated')}`,
      `Ollama: ${info.ollamaReachable ? 'Running' : (info.ollamaInstalled ? 'Installed (starting...)' : 'Not installed')}${modelList.length ? ` (${modelList.join(', ')})` : ''}`,
      `Whisper (voice): ${info.sttReachable ? 'Running' : (info.sttInstalled ? 'Installed (auto-starts)' : 'Not installed')}`,
      `Recommended: ${info.recommendedModel || 'qwen3.5:4b'}${info.reason ? ` — ${info.reason}` : ''}`,
    ];
    setupUi.hwInfo.textContent = lines.join('\n');

    if (Array.isArray(info.candidates) && info.candidates.length && setupUi.modelSelect) {
      setupUi.modelSelect.textContent = '';
      for (const c of info.candidates) {
        const opt = document.createElement('option');
        opt.value = c.model || c.name || c;
        opt.textContent = c.label || `${opt.value}${c.size ? ` (${c.size})` : ''}`;
        if (opt.value === info.recommendedModel) opt.selected = true;
        setupUi.modelSelect.appendChild(opt);
      }
    } else if (info.recommendedModel && setupUi.modelSelect) {
      setupUi.modelSelect.value = info.recommendedModel;
    }

    if (info.ollamaReachable === false) {
      showSetupBanner('Ollama is not ready yet. Open Settings → Model setup wizard to install Ollama & Whisper.');
      setupUi.status.textContent = info.install?.command ? `Install tip: ${info.install.command}` : 'Ollama not running. Click "Install Ollama".';
    } else if (!modelList.length) {
      showSetupBanner(`No local models installed yet. Pull ${info.recommendedModel || 'qwen3.5:4b'} in Settings.`);
      setupUi.status.textContent = 'Ready to pull your recommended model.';
    } else if (!info.sttInstalled) {
      showSetupBanner('Whisper voice engine is missing. Click Setup to install Whisper for mic & call audio.');
      setupUi.status.textContent = 'Ollama ready. Click "Install Whisper (voice)" to enable mic & call audio.';
    } else {
      hideSetupBanner();
      setupUi.status.textContent = 'All set — Ollama, model, and Whisper are ready.';
    }
  } catch (err) {
    setupUi.status.textContent = 'Detection error: ' + (err.message || err);
  }
});

setupUi.btnInstallWhisper?.addEventListener('click', async () => {
  if (typeof window.ownora.installWhisper !== 'function') {
    setupUi.status.textContent = 'Whisper installer is not available in this build.';
    return;
  }
  setupUi.btnInstallWhisper.disabled = true;
  setupUi.status.textContent = 'Checking / installing Whisper (faster-whisper-server)...';
  try {
    const res = await window.ownora.installWhisper();
    if (res?.ok) {
      const nextUrl = res.sttUrl || 'http://127.0.0.1:8000/v1';
      state.settings.sttUrl = nextUrl;
      if (setUi.sttUrl) setUi.sttUrl.value = nextUrl;
      setupUi.status.textContent = res.alreadyInstalled
        ? 'Whisper is already installed and configured.'
        : 'Whisper installed and configured at ' + nextUrl;
    } else {
      setupUi.status.textContent = res?.error || 'Whisper install failed.';
      if (res?.needsPython) {
        window.ownora.openExternal?.('https://www.python.org/downloads').catch(() => {});
      }
    }
  } catch (err) {
    setupUi.status.textContent = 'Whisper install error: ' + (err.message || err);
  } finally {
    setupUi.btnInstallWhisper.disabled = false;
  }
});

if (typeof window.ownora.onWhisperProgress === 'function') {
  window.ownora.onWhisperProgress((p) => {
    if (p?.status && setupUi.status) setupUi.status.textContent = p.status;
  });
}

setupUi.btnInstall?.addEventListener('click', async () => {
  if (typeof window.ownora.installOllama !== 'function') {
    setupUi.status.textContent = 'Installer action is not available in this build.';
    return;
  }
  setupUi.status.textContent = 'Starting Ollama install...';
  try {
    const res = await window.ownora.installOllama();
    if (res?.description) setupUi.status.textContent = res.description;
    else if (res?.message) setupUi.status.textContent = res.message;
    else if (res?.command) setupUi.status.textContent = `Run in terminal: ${res.command}`;
    else setupUi.status.textContent = 'Opened Ollama installer instructions.';
  } catch (err) {
    setupUi.status.textContent = 'Install error: ' + (err.message || err);
  }
});

let activePullModel = '';

setupUi.btnPull?.addEventListener('click', async () => {
  if (typeof window.ownora.pullModel !== 'function') {
    setupUi.status.textContent = 'Model download is not available in this build.';
    return;
  }
  const model = setupUi.modelSelect?.value || setUi.model.value.trim() || 'qwen3.5:4b';
  activePullModel = model;
  setupUi.btnPull.disabled = true;
  setupUi.btnAbort.disabled = false;
  setSetupProgress(0, `Starting pull: ${model}...`);
  setupUi.status.textContent = `Pulling ${model}...`;
  try {
    const res = await window.ownora.pullModel({ model, baseUrl: setUi.baseUrl.value.trim() || undefined });
    if (res && res.ok === false) {
      activePullModel = '';
      setupUi.btnPull.disabled = false;
      setupUi.btnAbort.disabled = true;
      setupUi.status.textContent = res.error || 'Could not start model download.';
    } else if (res?.error) {
      activePullModel = '';
      setupUi.btnPull.disabled = false;
      setupUi.btnAbort.disabled = true;
      setupUi.status.textContent = res.error;
    }
    // Otherwise download runs in background and completes via onSetupProgress (p.done === true).
  } catch (err) {
    activePullModel = '';
    setupUi.btnPull.disabled = false;
    setupUi.btnAbort.disabled = true;
    setupUi.status.textContent = 'Pull error: ' + (err.message || err);
  }
});

setupUi.btnAbort?.addEventListener('click', () => {
  try { window.ownora.abortPull?.(); } catch { /* ignore */ }
  setupUi.status.textContent = 'Canceling download...';
});

window.ownora.onSetupProgress?.((p) => {
  if (!p) return;
  const pct = typeof p.percent === 'number' ? p.percent : (p.total ? (p.completed / p.total) * 100 : 0);
  if (p.error) {
    setupUi.status.textContent = p.error;
    setSetupProgress(pct, p.status || p.error);
    if (p.done) {
      activePullModel = '';
      setupUi.btnPull.disabled = false;
      setupUi.btnAbort.disabled = true;
    }
    return;
  }
  if (p.done) {
    const finishedModel = p.model || activePullModel;
    activePullModel = '';
    setupUi.btnPull.disabled = false;
    setupUi.btnAbort.disabled = true;
    setSetupProgress(100, finishedModel ? `Done — ${finishedModel}` : 'Done');
    if (finishedModel) {
      setUi.model.value = finishedModel;
      setupUi.status.textContent = `Pulled ${finishedModel}. Set as active model.`;
    } else {
      setupUi.status.textContent = 'Model download complete.';
    }
    hideSetupBanner();
    return;
  }
  setSetupProgress(pct, `${p.status || 'Downloading'} · ${Math.round(pct)}%`);
});

function baseUrlPlaceholder() {
  return setUi.provider.value === 'ollama' ? 'http://127.0.0.1:11434' : 'http://127.0.0.1:8080/v1';
}

setUi.provider.addEventListener('change', () => {
  setUi.baseUrl.placeholder = baseUrlPlaceholder();
});

function clampNumber(el, fallback, min, max) {
  const raw = String(el.value).trim();
  const n = Number(raw);
  return raw !== '' && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

function updateWindowUi(ws) {
  const platform = ws?.platform || state.platform || '';
  if (ws?.platform) state.platform = ws.platform;
  const isMac = platform === 'darwin';
  const isLinux = platform === 'linux';
  const mod = isMac ? '⌘' : 'Ctrl';
  const status = ws?.contentProtection || ws || {};
  const supported = Boolean(status.supported);
  const enabled = Boolean(status.enabled);
  const active = Boolean(status.active);

  setUi.contentProtection.checked = enabled;
  setUi.contentProtection.disabled = !supported;
  setUi.shareShield.disabled = !supported;
  setUi.shareShield.classList.toggle('unsupported', !supported);
  setUi.shareShield.classList.toggle('off', supported && !active);
  if (!supported) {
    setUi.shareShield.textContent = 'Share-hide: N/A';
    setUi.shareShield.title = 'Screen-share capture protection is supported on Windows and macOS only.';
    setUi.contentProtectionNote.textContent = isLinux
      ? 'Linux does not expose an Electron API to exclude windows from screen capture. Frameless header, tray icon, and taskbar hiding still work.'
      : 'Not supported by Electron on this OS (available on Windows 10/11 and macOS).';
  } else {
    setUi.shareShield.textContent = active ? 'Share-hide: ON' : 'Share-hide: OFF';
    setUi.shareShield.title = active
      ? 'Window is excluded from screen sharing and capture. Click to make it visible.'
      : 'Window is visible in screen sharing and capture. Click to hide it.';
    setUi.contentProtectionNote.textContent = active
      ? 'Active: excluded from screen capture in Meet, Zoom, Teams, Slack, and screenshots (Windows/macOS).'
      : 'Off: window can appear in screen sharing, recordings, and screenshots.';
  }

  const mini = Boolean(ws?.miniHud);
  document.body.classList.toggle('mini-hud', mini);
  if (setUi.miniHud) {
    setUi.miniHud.classList.toggle('active', mini);
    setUi.miniHud.setAttribute('aria-pressed', mini ? 'true' : 'false');
    setUi.miniHud.textContent = mini ? 'Full' : 'Mini';
    const mhKey = formatHotkey(state.settings.hotkeys?.miniHud || DEFAULT_HOTKEYS.miniHud, isMac);
    setUi.miniHud.title = `${mini ? 'Exit' : 'Enter'} compact Mini-HUD mode (${mhKey})`;
  }

  const ct = Boolean(ws?.clickThrough);
  if (setUi.clickThroughBar) {
    setUi.clickThroughBar.classList.toggle('hidden', !ct);
    const ctKey = formatHotkey(state.settings.hotkeys?.clickThrough || DEFAULT_HOTKEYS.clickThrough, isMac);
    if (setUi.clickThroughText) {
      setUi.clickThroughText.textContent = `Click-through ON — press ${ctKey} to interact`;
    }
  }

  const hideTb = ws?.hideFromTaskbar !== false;
  setUi.hideTaskbar.checked = hideTb;
  const toggleKey = formatHotkey(state.settings.hotkeys?.toggle || DEFAULT_HOTKEYS.toggle, isMac);
  const answerKey = formatHotkey(state.settings.hotkeys?.answer || DEFAULT_HOTKEYS.answer, isMac);
  setUi.btnHideTray.title = `Hide to tray (${toggleKey})`;
  if (hideTb) {
    setUi.hideTaskbarNote.textContent = isMac
      ? `Active: hidden from the Dock. Use the menu bar tray icon or ${toggleKey} to show/hide.`
      : isLinux
        ? `Active: taskbar hide requested (depends on desktop environment). Use the system tray icon or ${toggleKey} to show/hide.`
        : `Active: hidden from the taskbar. Find Ownora in the system tray ("Show hidden icons") or press ${toggleKey}.`;
  } else {
    setUi.hideTaskbarNote.textContent = isMac
      ? `Off: shown in the Dock. You can still use ${toggleKey} to hide to the tray.`
      : `Off: shown in the taskbar. You can still use ${toggleKey} to hide to the tray.`;
  }

  if (setUi.alwaysOnTop) {
    setUi.alwaysOnTop.checked = ws?.alwaysOnTop !== false;
  }
  if (setUi.opacity && ws?.opacity !== undefined) {
    setUi.opacity.value = String(ws.opacity);
    setUi.opacityValue.textContent = `${Math.round(Number(ws.opacity) * 100)}%`;
  }

  if (setUi.privacySummary) {
    setUi.privacySummary.textContent =
      `Everything stays on this computer. No account, no sign in, no ads, no tracking. ` +
      `Use ${answerKey} to answer, ${toggleKey} to show/hide, or ${mod}+Alt+Arrows to snap corners.`;
  }
}

setUi.miniHud?.addEventListener('click', async () => {
  const next = !document.body.classList.contains('mini-hud');
  document.body.classList.toggle('mini-hud', next);
  setUi.miniHud.classList.toggle('active', next);
  setUi.miniHud.setAttribute('aria-pressed', next ? 'true' : 'false');
  setUi.miniHud.textContent = next ? 'Full' : 'Mini';
  if (typeof window.ownora.setMiniHud === 'function') {
    try {
      await window.ownora.setMiniHud(next);
      updateWindowUi(await window.ownora.getWindowStatus());
    } catch {
      // Keep local toggle if IPC unavailable.
    }
  }
});

setUi.shareShield.addEventListener('click', async () => {
  const next = state.settings.contentProtection === false;
  const status = await window.ownora.setContentProtection(next);
  state.settings.contentProtection = status.enabled;
  updateWindowUi(await window.ownora.getWindowStatus());
});

setUi.btnHideTray.addEventListener('click', () => {
  window.ownora.hideToTray();
});

setUi.btnQuitApp.addEventListener('click', () => {
  window.ownora.quitApp();
});

setUi.opacity.addEventListener('input', () => {
  const v = Number(setUi.opacity.value);
  setUi.opacityValue.textContent = `${Math.round(v * 100)}%`;
  window.ownora.setOpacity(v).catch(() => {});
});

window.ownora.onWindowStatus((ws) => {
  if (ws?.contentProtection) state.settings.contentProtection = ws.contentProtection.enabled;
  if (typeof ws?.hideFromTaskbar === 'boolean') state.settings.hideFromTaskbar = ws.hideFromTaskbar;
  if (typeof ws?.alwaysOnTop === 'boolean') state.settings.alwaysOnTop = ws.alwaysOnTop;
  if (typeof ws?.opacity === 'number') state.settings.opacity = ws.opacity;
  updateWindowUi(ws);
});

setUi.btnSave.addEventListener('click', async () => {
  const hotkeys = {
    answer: setUi.hkAnswer?.value.trim() || DEFAULT_HOTKEYS.answer,
    toggle: setUi.hkToggle?.value.trim() || DEFAULT_HOTKEYS.toggle,
    clickThrough: setUi.hkClickThrough?.value.trim() || DEFAULT_HOTKEYS.clickThrough,
    miniHud: setUi.hkMiniHud?.value.trim() || DEFAULT_HOTKEYS.miniHud,
    captureCode: setUi.hkCaptureCode?.value.trim() || DEFAULT_HOTKEYS.captureCode,
  };
  state.settings = await window.ownora.saveSettings({
    provider: setUi.provider.value,
    baseUrl: setUi.baseUrl.value.trim(),
    model: setUi.model.value.trim(),
    visionModel: setUi.visionModel?.value.trim() || 'qwen2.5vl:3b',
    sttUrl: setUi.sttUrl.value.trim(),
    sttModel: setUi.sttModel.value.trim(),
    firecrawlKey: $('setFirecrawlKey')?.value.trim() || '',
    thinking: setUi.thinking.checked,
    contentProtection: setUi.contentProtection.checked,
    hideFromTaskbar: setUi.hideTaskbar.checked,
    alwaysOnTop: setUi.alwaysOnTop.checked,
    opacity: clampNumber(setUi.opacity, 1, 0.4, 1),
    maxTokens: Math.round(clampNumber(setUi.maxTokens, 350, 60, 1200)),
    temperature: clampNumber(setUi.temp, 0.4, 0, 1),
    hotkeys,
    hotkey: hotkeys.answer,
    toggleHotkey: hotkeys.toggle,
  });
  setUi.sttUrl.value = state.settings.sttUrl || '';
  updateWindowUi(await window.ownora.getWindowStatus());
  setUi.status.textContent = 'Saved.';
});

setUi.btnList.addEventListener('click', async () => {
  setUi.status.textContent = 'Checking model server...';
  try {
    const names = await window.ownora.listModels({
      provider: setUi.provider.value,
      baseUrl: setUi.baseUrl.value.trim(),
    });
    setUi.modelList.textContent = '';
    names.forEach((name) => {
      const opt = document.createElement('option');
      opt.value = name;
      setUi.modelList.appendChild(opt);
    });
    setUi.status.textContent = names.length
      ? `Found ${names.length} model${names.length > 1 ? 's' : ''}. Pick one in the Model name box, then Save.`
      : 'No models found. Download a model first.';
  } catch (err) {
    setUi.status.textContent = err.message || String(err);
  }
});

let mockRecorder = null;
let mockRecStream = null;
let mockRecChunks = [];

function cancelMockRecording() {
  if (mockRecorder) {
    try { mockRecorder.onstop = null; } catch { /* ignore */ }
    try { if (mockRecorder.state !== 'inactive') mockRecorder.stop(); } catch { /* ignore */ }
    mockRecorder = null;
  }
  if (mockRecStream) {
    try { mockRecStream.getTracks().forEach((t) => t.stop()); } catch { /* ignore */ }
    mockRecStream = null;
  }
  mockRecChunks = [];
  if (mockUi.btnMic) mockUi.btnMic.textContent = 'Speak answer';
  syncMockMicDisabled();
}

function syncMockMicDisabled() {
  if (!mockUi.btnMic) return;
  if (!mockRecorder) mockUi.btnMic.disabled = mockUi.answer.disabled;
}

const mockAnswerObserver = new MutationObserver(syncMockMicDisabled);
if (mockUi.answer) {
  mockAnswerObserver.observe(mockUi.answer, { attributes: true, attributeFilter: ['disabled'] });
}

mockUi.btnMic?.addEventListener('click', async () => {
  if (mockRecorder) {
    mockRecorder.stop();
    return;
  }
  if (!state.settings.sttUrl) {
    mockUi.status.textContent = 'Set a local speech-to-text URL in Settings first (e.g. http://127.0.0.1:8000/v1).';
    return;
  }
  try {
    mockRecStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    mockRecChunks = [];
    mockRecorder = new MediaRecorder(mockRecStream);
    mockRecorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) mockRecChunks.push(ev.data);
    };
    mockRecorder.onstop = async () => {
      const mime = mockRecorder?.mimeType || 'audio/webm';
      const blob = new Blob(mockRecChunks, { type: mime });
      mockRecStream?.getTracks().forEach((t) => t.stop());
      mockRecStream = null;
      mockRecorder = null;
      mockUi.btnMic.textContent = 'Speak answer';
      syncMockMicDisabled();
      if (!blob.size) return;
      mockUi.status.textContent = 'Transcribing answer...';
      try {
        const arr = new Uint8Array(await blob.arrayBuffer());
        let bin = '';
        for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
        const base64 = btoa(bin);
        const res = await window.ownora.transcribe({ base64, mime });
        const txt = String(res?.text || '').trim();
        if (txt) {
          mockUi.answer.value = mockUi.answer.value.trim() ? `${mockUi.answer.value.trim()} ${txt}` : txt;
          mockUi.status.textContent = 'Transcribed — review or click Send answer.';
        } else {
          mockUi.status.textContent = 'No speech detected.';
        }
      } catch (err) {
        mockUi.status.textContent = err.message || String(err);
      }
    };
    mockRecorder.start();
    mockUi.btnMic.textContent = 'Stop recording';
    mockUi.status.textContent = 'Listening... click Stop recording when done.';
  } catch (err) {
    mockRecStream?.getTracks().forEach((t) => t.stop());
    mockRecStream = null;
    mockRecorder = null;
    mockUi.btnMic.textContent = 'Speak answer';
    mockUi.status.textContent = err.message || 'Microphone permission denied.';
  }
});

/* ---------- Career tools (Resume tab) ---------- */

const careerUi = {
  url: $('careerUrlInput'),
  btnMatch: $('btnMatchJobs'),
  matchStatus: $('careerMatchStatus'),
  matchList: $('careerMatchList'),
  btnCover: $('btnCoverLetter'),
  btnDm: $('btnColdDm'),
  btnReferral: $('btnReferralEmail'),
  btnStar: $('btnStarStories'),
  bullets: $('bulletInput'),
  btnBullets: $('btnRewriteBullets'),
  salaryQ: $('salaryQuestion'),
  btnSalary: $('btnSalaryCoach'),
  outputWrap: $('careerOutputWrap'),
  outputLabel: $('careerOutputLabel'),
  output: $('careerOutput'),
  status: $('careerStatus'),
  btnStop: $('btnCareerStop'),
  btnCopy: $('btnCareerCopy'),
};

let careerStreamId = null;

function setCareerButtonsDisabled(disabled) {
  [careerUi.btnCover, careerUi.btnDm, careerUi.btnReferral, careerUi.btnStar, careerUi.btnBullets, careerUi.btnSalary].forEach((b) => {
    if (b) b.disabled = disabled;
  });
  if (careerUi.btnStop) careerUi.btnStop.disabled = !disabled;
}

async function runCareerTask(task, label, params = {}) {
  if (careerStreamId) return;
  const resume = resumeUi.resume.value;
  const jd = resumeUi.jd.value;
  state.profile = await window.ownora.saveProfile({ resume, jd });
  careerUi.outputWrap?.classList.remove('hidden');
  if (careerUi.outputLabel) careerUi.outputLabel.textContent = label;
  if (careerUi.output) careerUi.output.textContent = '';
  if (careerUi.status) careerUi.status.textContent = 'Generating locally...';
  setCareerButtonsDisabled(true);

  const id = `career-${Date.now()}`;
  careerStreamId = id;
  let full = '';
  const started = performance.now();

  const onChunk = (d) => {
    if (d.id !== id) return;
    full += d.text || '';
    if (careerUi.output) careerUi.output.textContent = full;
  };
  const onDone = (d) => {
    if (d.id !== id) return;
    careerStreamId = null;
    setCareerButtonsDisabled(false);
    const secs = ((performance.now() - started) / 1000).toFixed(1);
    if (careerUi.status) careerUi.status.textContent = full.trim() ? `Done in ${secs}s.` : 'No text returned by the model.';
  };
  const onError = (d) => {
    if (d.id !== id) return;
    careerStreamId = null;
    setCareerButtonsDisabled(false);
    if (careerUi.status) careerUi.status.textContent = d.message || 'Generation failed.';
  };

  window.ownora.onChunk(onChunk);
  window.ownora.onDone(onDone);
  window.ownora.onError(onError);
  try {
    await window.ownora.startChat({ id, task, params });
  } catch (err) {
    careerStreamId = null;
    setCareerButtonsDisabled(false);
    if (careerUi.status) careerUi.status.textContent = err.message || String(err);
  }
}

careerUi.btnStop?.addEventListener('click', () => {
  if (!careerStreamId) return;
  const id = careerStreamId;
  careerStreamId = null;
  setCareerButtonsDisabled(false);
  if (careerUi.status) careerUi.status.textContent = 'Stopped.';
  window.ownora.abortChat(id).catch(() => {});
});

careerUi.btnCopy?.addEventListener('click', async () => {
  const txt = careerUi.output?.textContent || '';
  if (!txt) return;
  try {
    await navigator.clipboard.writeText(txt);
    if (careerUi.status) careerUi.status.textContent = 'Copied.';
  } catch {
    if (careerUi.status) careerUi.status.textContent = 'Could not copy.';
  }
});

careerUi.btnMatch?.addEventListener('click', async () => {
  const url = careerUi.url?.value.trim() || '';
  const resume = resumeUi.resume.value || '';
  if (!url) {
    if (careerUi.matchStatus) careerUi.matchStatus.textContent = 'Paste a company careers URL first.';
    return;
  }
  state.profile = await window.ownora.saveProfile({ resume, jd: resumeUi.jd.value });
  if (careerUi.matchStatus) careerUi.matchStatus.textContent = 'Fetching and matching roles...';
  if (careerUi.matchList) {
    careerUi.matchList.textContent = '';
    careerUi.matchList.classList.add('hidden');
  }
  try {
    const res = await window.ownora.matchCareerPage({ url, resume });
    if (!res?.ok) {
      if (careerUi.matchStatus) careerUi.matchStatus.textContent = res?.error || 'Could not match roles.';
      return;
    }
    const matches = Array.isArray(res.matches) ? res.matches : [];
    if (careerUi.matchStatus) {
      careerUi.matchStatus.textContent = `Found ${matches.length} matching role${matches.length === 1 ? '' : 's'} via ${res.source}.`;
    }
    if (careerUi.matchList && matches.length) {
      careerUi.matchList.classList.remove('hidden');
      matches.forEach((job) => {
        const row = document.createElement('div');
        row.className = 'card';
        row.style.margin = '4px 0';
        row.style.padding = '8px 10px';
        const top = document.createElement('div');
        top.className = 'row between wrap';
        const title = document.createElement('b');
        title.textContent = job.title;
        const badge = document.createElement('span');
        badge.className = 'hint';
        badge.textContent = `${job.score}/100 match`;
        top.append(title, badge);
        row.appendChild(top);
        if (job.matchedSkills?.length) {
          const skills = document.createElement('div');
          skills.className = 'hint';
          skills.textContent = `Matched: ${job.matchedSkills.slice(0, 6).join(', ')}`;
          row.appendChild(skills);
        }
        const actions = document.createElement('div');
        actions.className = 'row wrap';
        const btnUse = document.createElement('button');
        btnUse.className = 'ghost small';
        btnUse.type = 'button';
        btnUse.textContent = 'Use as target JD';
        btnUse.addEventListener('click', () => {
          resumeUi.jd.value = `${job.title}\n${job.url}\n${job.snippet || ''}`.trim();
          queueProfileSave();
          if (careerUi.matchStatus) careerUi.matchStatus.textContent = `Loaded "${job.title}" into Target JD.`;
        });
        actions.appendChild(btnUse);
        if (job.url) {
          const btnOpen = document.createElement('button');
          btnOpen.className = 'ghost small';
          btnOpen.type = 'button';
          btnOpen.textContent = 'Open role';
          btnOpen.addEventListener('click', () => window.ownora.openExternal?.(job.url).catch(() => {}));
          actions.appendChild(btnOpen);
        }
        row.appendChild(actions);
        careerUi.matchList.appendChild(row);
      });
    }
  } catch (err) {
    if (careerUi.matchStatus) careerUi.matchStatus.textContent = err.message || String(err);
  }
});

careerUi.btnCover?.addEventListener('click', () => runCareerTask('cover_letter', 'Tailored cover letter'));
careerUi.btnDm?.addEventListener('click', () => runCareerTask('cold_dm', 'Recruiter LinkedIn DM', { kind: 'linkedin' }));
careerUi.btnReferral?.addEventListener('click', () => runCareerTask('cold_dm', 'Referral request email', { kind: 'referral' }));
careerUi.btnStar?.addEventListener('click', () => runCareerTask('star_stories', 'STAR story bank (6 stories)'));
careerUi.btnBullets?.addEventListener('click', () => {
  const bullets = careerUi.bullets?.value.trim() || '';
  if (!bullets) {
    careerUi.outputWrap?.classList.remove('hidden');
    if (careerUi.status) careerUi.status.textContent = 'Paste at least one resume bullet first.';
    return;
  }
  runCareerTask('bullet_rewrite', 'Rewritten resume bullets', { bullets });
});
careerUi.btnSalary?.addEventListener('click', () => {
  const question = careerUi.salaryQ?.value || 'What is your expected CTC?';
  runCareerTask('salary_coach', `HR & Salary Coach: ${question}`, { question });
});

/* ---------- Start ---------- */

async function init() {
  const s = await window.ownora.getState();
  state.settings = s.settings || {};
  state.profile = s.profile || { resume: '', jd: '' };
  state.dataDir = s.dataDir || '';

  setUi.provider.value = state.settings.provider || 'ollama';
  setUi.baseUrl.value = state.settings.baseUrl || '';
  setUi.model.value = state.settings.model || '';
  if (setUi.visionModel) setUi.visionModel.value = state.settings.visionModel || '';
  setUi.sttUrl.value = state.settings.sttUrl || '';
  setUi.sttModel.value = state.settings.sttModel || 'whisper-1';
  if ($('setFirecrawlKey')) $('setFirecrawlKey').value = state.settings.firecrawlKey || '';
  setUi.thinking.checked = state.settings.thinking === true;

  const hk = { ...DEFAULT_HOTKEYS, ...(state.settings.hotkeys || {}) };
  if (setUi.hkAnswer) setUi.hkAnswer.value = hk.answer;
  if (setUi.hkToggle) setUi.hkToggle.value = hk.toggle;
  if (setUi.hkClickThrough) setUi.hkClickThrough.value = hk.clickThrough;
  if (setUi.hkMiniHud) setUi.hkMiniHud.value = hk.miniHud;
  if (setUi.hkCaptureCode) setUi.hkCaptureCode.value = hk.captureCode;

  updateWindowUi(s.windowStatus || {
    contentProtection: s.contentProtection || { supported: false, enabled: state.settings.contentProtection !== false, active: false },
    hideFromTaskbar: state.settings.hideFromTaskbar !== false,
  });
  setUi.maxTokens.value = state.settings.maxTokens || 350;
  setUi.temp.value = state.settings.temperature ?? 0.4;
  ui.sensitivity.value = state.settings.sensitivity || 'normal';
  if (setUi.dataDir) setUi.dataDir.textContent = state.dataDir;
  setUi.baseUrl.placeholder = baseUrlPlaceholder();

  // Gentle dismissible GitHub star banner on first open.
  const starBanner = $('starBanner');
  if (starBanner && state.settings.starBannerDismissed !== true) {
    starBanner.classList.remove('hidden');
  }
  const openExt = (url) => window.ownora.openExternal?.(url).catch(() => {});
  $('btnStarRepo')?.addEventListener('click', () => openExt('https://github.com/ganeshkrishnareddy/ownora'));
  $('btnCoffeeApp')?.addEventListener('click', () => openExt('https://buymeacoffee.com/pganeshkrik'));
  $('btnSettingsStar')?.addEventListener('click', () => openExt('https://github.com/ganeshkrishnareddy/ownora'));
  $('btnSettingsCoffee')?.addEventListener('click', () => openExt('https://buymeacoffee.com/pganeshkrik'));
  $('btnSettingsSite')?.addEventListener('click', () => openExt('https://ownora.online'));
  $('btnDismissStar')?.addEventListener('click', async () => {
    starBanner?.classList.add('hidden');
    state.settings = await window.ownora.saveSettings({ starBannerDismissed: true });
  });

  // 5-step interactive Guided Tour (shown once on first launch, replayable from Settings).
  const TOUR_STEPS = [
    { tab: 'coach', title: '1. Coach & instant openers', body: 'Type, record your mic, or listen to call audio. Quick opening lines appear in under 200 ms while your local model streams a resume-backed answer. Use Capture code for coding screenshots.' },
    { tab: 'resume', title: '2. Resume, ATS & Career tools', body: 'Import PDF/DOCX/TXT/MD resumes and run an instant 0–100 ATS check. Below it, use the Career-page job matcher, Cover letter / LinkedIn DM / Referral generator, STAR story bank, Bullet rewriter, and Salary & HR coach.' },
    { tab: 'mock', title: '3. Mock interview v2', body: 'Practise behavioural, technical, coding, case, or HR rounds with a live timer, spoken questions, Structure / Clarity / Impact rubric bars, and follow-up probing questions.' },
    { tab: 'history', title: '4. Local history & export', body: 'Every saved live answer and scored mock session stays on this computer. Export one session or your full history as Markdown or CSV anytime.' },
    { tab: 'settings', title: '5. One-click setup & privacy', body: 'Click Detect my hardware to install Ollama, pull the best model for your RAM, and install Whisper voice input. Customize hotkeys, Mini-HUD, click-through, and Share-hide here.' },
  ];
  const tourOverlay = $('tourOverlay');
  const tourStepTag = $('tourStepTag');
  const tourTitle = $('tourTitle');
  const tourBody = $('tourBody');
  const btnTourBack = $('btnTourBack');
  const btnTourNext = $('btnTourNext');
  let tourIdx = 0;

  function renderTourStep(i) {
    tourIdx = Math.max(0, Math.min(TOUR_STEPS.length - 1, i));
    const step = TOUR_STEPS[tourIdx];
    document.querySelector(`#tabs button[data-tab="${step.tab}"]`)?.click();
    if (tourStepTag) tourStepTag.textContent = `Step ${tourIdx + 1} of ${TOUR_STEPS.length}`;
    if (tourTitle) tourTitle.textContent = step.title;
    if (tourBody) tourBody.textContent = step.body;
    if (btnTourBack) btnTourBack.disabled = tourIdx === 0;
    if (btnTourNext) btnTourNext.textContent = tourIdx === TOUR_STEPS.length - 1 ? 'Done' : 'Next';
  }
  async function closeTour() {
    tourOverlay?.classList.add('hidden');
    state.settings = await window.ownora.saveSettings({ tourDone: true });
    document.querySelector('#tabs button[data-tab="coach"]')?.click();
  }
  $('btnTourSkip')?.addEventListener('click', closeTour);
  btnTourBack?.addEventListener('click', () => renderTourStep(tourIdx - 1));
  btnTourNext?.addEventListener('click', () => {
    if (tourIdx >= TOUR_STEPS.length - 1) closeTour();
    else renderTourStep(tourIdx + 1);
  });
  $('btnReplayTour')?.addEventListener('click', () => {
    tourOverlay?.classList.remove('hidden');
    renderTourStep(0);
  });
  if (tourOverlay && state.settings.tourDone !== true) {
    tourOverlay.classList.remove('hidden');
    renderTourStep(0);
  }

  // Auto-check local Ollama + Whisper in background without crashing or blocking startup.
  if (typeof window.ownora.detectSetup === 'function') {
    window.ownora.detectSetup().then((info) => {
      const hasModels = Array.isArray(info?.models) && info.models.length > 0;
      if (!info?.ollamaInstalled) {
        showSetupBanner('Ollama is not installed yet. Click Setup to install Ollama & Whisper automatically.');
      } else if (!hasModels) {
        showSetupBanner(`No local AI model yet. Click Setup to pull ${info.recommendedModel || 'qwen3.5:4b'}.`);
      } else if (!info?.sttInstalled) {
        showSetupBanner('Whisper voice engine is not installed yet. Click Setup to enable mic & call audio.');
      }
    }).catch(() => {});
  }

  resumeUi.resume.value = state.profile.resume || '';
  resumeUi.jd.value = state.profile.jd || '';
}

init().catch((err) => {
  ui.answerMeta.textContent = 'Startup error: ' + (err.message || err);
});
