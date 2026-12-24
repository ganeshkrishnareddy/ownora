// Ownora desktop shell. All network calls and file access stay in this process.
// The page has no Node access (contextIsolation + sandbox).

import {
  app,
  BrowserWindow,
  ipcMain,
  globalShortcut,
  session,
  desktopCapturer,
  Tray,
  Menu,
  nativeImage,
  dialog,
  shell,
  screen,
} from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { normalizeBase, streamChat, listModels, supportsThinking } from './src/core/llm.mjs';
import { analyzeAts } from './src/core/ats.mjs';
import { buildMessages } from './src/core/prompt.mjs';
import { loadJson, saveJson } from './src/core/store.mjs';
import { normalizeSttUrl, sttEndpoint } from './src/core/stt.mjs';
import { createServices, findOllamaExe, findSttExe } from './src/core/services.mjs';
import { detectHardware, recommendModel, ollamaInstallCommand, pullOllamaModel } from './src/core/setup.mjs';
import { getFillers } from './src/core/fillers.mjs';
import { extractResumeText } from './src/core/resume-import.mjs';
import { streamVisionChat, buildVisionPrompt } from './src/core/vision.mjs';
import { formatSessionsMarkdown, formatSessionsCsv } from './src/core/mock-v2.mjs';
import { matchCareerPage } from './src/core/career-match.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_HOTKEYS = {
  answer: 'CommandOrControl+Shift+A',
  toggle: 'CommandOrControl+Shift+H',
  clickThrough: 'CommandOrControl+Shift+X',
  miniHud: 'CommandOrControl+Shift+M',
  captureCode: 'CommandOrControl+Alt+C',
};

const SNAP_SHORTCUTS = [
  ['CommandOrControl+Alt+Left', 'top-left'],
  ['CommandOrControl+Alt+Right', 'top-right'],
  ['CommandOrControl+Alt+Up', 'top-center'],
  ['CommandOrControl+Alt+Down', 'bottom-right'],
];

const DEFAULT_SETTINGS = {
  provider: 'ollama',
  baseUrl: 'http://127.0.0.1:11434',
  model: 'qwen2.5:1.5b',
  visionModel: 'qwen2.5vl:3b',
  thinking: false,
  sttUrl: '',
  sttModel: 'whisper-1',
  firecrawlKey: '',
  maxTokens: 350,
  temperature: 0.4,
  sensitivity: 'normal',
  contentProtection: true,
  hideFromTaskbar: true,
  alwaysOnTop: true,
  opacity: 1,
  starBannerDismissed: false,
  firstRunSetupDone: false,
  tourDone: false,
  clickThrough: false,
  miniHud: false,
  hotkey: DEFAULT_HOTKEYS.answer,
  toggleHotkey: DEFAULT_HOTKEYS.toggle,
  hotkeys: { ...DEFAULT_HOTKEYS },
};

const NORMAL_MIN_SIZE = { width: 380, height: 520 };
const MINI_HUD_HEIGHT = 148;
const MINI_HUD_MIN_SIZE = { width: 320, height: 110 };

let win = null;
let tray = null;
let dataDir = '';
let services = null;
let pullController = null;
let capturingRegion = false;
let clickThroughActive = false;
let miniHudActive = false;
let normalBounds = null;
const controllers = new Map();
const visionControllers = new Map();
const thinkingCache = new Map();

const settingsFile = () => path.join(dataDir, 'settings.json');
const profileFile = () => path.join(dataDir, 'profile.json');
const sessionsFile = () => path.join(dataDir, 'sessions.json');

function normalizeSettings(raw = {}, prev = {}) {
  const merged = { ...DEFAULT_SETTINGS, ...prev, ...(raw || {}) };
  const prevHk = { ...DEFAULT_HOTKEYS, ...(prev && typeof prev.hotkeys === 'object' && prev.hotkeys ? prev.hotkeys : {}) };
  if (!prev || !prev.hotkeys) {
    if (prev?.hotkey) prevHk.answer = prev.hotkey;
    if (prev?.toggleHotkey) prevHk.toggle = prev.toggleHotkey;
  }
  const rawHk = raw && typeof raw.hotkeys === 'object' && raw.hotkeys ? raw.hotkeys : null;
  const hotkeys = { ...prevHk, ...(rawHk || {}) };
  if (raw && raw.hotkey !== undefined && (!rawHk || rawHk.answer === undefined)) {
    hotkeys.answer = raw.hotkey;
  }
  if (raw && raw.toggleHotkey !== undefined && (!rawHk || rawHk.toggle === undefined)) {
    hotkeys.toggle = raw.toggleHotkey;
  }
  for (const key of Object.keys(DEFAULT_HOTKEYS)) {
    const val = typeof hotkeys[key] === 'string' ? hotkeys[key].trim() : '';
    hotkeys[key] = val || DEFAULT_HOTKEYS[key];
  }
  merged.hotkeys = hotkeys;
  merged.hotkey = hotkeys.answer;
  merged.toggleHotkey = hotkeys.toggle;
  merged.visionModel = typeof merged.visionModel === 'string' && merged.visionModel.trim()
    ? merged.visionModel.trim()
    : 'qwen2.5vl:3b';
  merged.clickThrough = false; // live state defaults off on startup so users never get locked out
  merged.miniHud = Boolean(merged.miniHud);
  return merged;
}

const currentSettings = () => normalizeSettings(loadJson(settingsFile(), {}));
const currentProfile = () => ({ resume: '', jd: '', ...loadJson(profileFile(), {}) });

function safeRegisterShortcut(accelerator, handler) {
  if (!accelerator) return;
  try {
    globalShortcut.register(accelerator, handler);
  } catch {
    // An invalid shortcut must not stop the app.
  }
}

function registerHotkeys(settings = currentSettings()) {
  const hk = { ...DEFAULT_HOTKEYS, ...(settings.hotkeys || {}) };
  globalShortcut.unregisterAll();
  safeRegisterShortcut(hk.answer || settings.hotkey || DEFAULT_HOTKEYS.answer, () => {
    if (win && !win.isDestroyed()) win.webContents.send('hotkey:answer');
  });
  safeRegisterShortcut(hk.toggle || settings.toggleHotkey || DEFAULT_HOTKEYS.toggle, () => {
    toggleWindowVisibility();
  });
  safeRegisterShortcut(hk.clickThrough, () => {
    applyClickThrough(!clickThroughActive);
  });
  safeRegisterShortcut(hk.miniHud, () => {
    applyMiniHud(!miniHudActive);
  });
  safeRegisterShortcut(hk.captureCode, () => {
    if (win && !win.isDestroyed()) {
      if (!win.isVisible()) showWindow();
      win.webContents.send('hotkey:captureCode');
    }
  });
  for (const [accel, corner] of SNAP_SHORTCUTS) {
    safeRegisterShortcut(accel, () => snapWindow(corner));
  }
}

const contentProtectionSupported = () => process.platform === 'win32' || process.platform === 'darwin';

function applyContentProtection(enabled) {
  if (!win || win.isDestroyed() || !contentProtectionSupported()) return false;
  const flag = Boolean(enabled);
  win.setContentProtection(flag);
  return flag;
}

function applyTaskbarVisibility(hide) {
  const flag = Boolean(hide);
  if (process.platform === 'darwin') {
    try {
      if (flag) app.dock?.hide();
      else app.dock?.show();
    } catch {
      // Optional on headless setups.
    }
  }
  if (win && !win.isDestroyed()) {
    try {
      win.setSkipTaskbar(flag);
    } catch {
      // Not supported by every Linux window manager.
    }
  }
  return flag;
}

function clampOpacity(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 1;
  return Math.min(1, Math.max(0.4, Math.round(n * 100) / 100));
}

function clampBoundsToWorkArea(bounds, workArea) {
  const w = Math.max(1, Math.min(bounds.width, workArea.width));
  const h = Math.max(1, Math.min(bounds.height, workArea.height));
  const x = Math.max(workArea.x, Math.min(workArea.x + workArea.width - w, bounds.x));
  const y = Math.max(workArea.y, Math.min(workArea.y + workArea.height - h, bounds.y));
  return { x: Math.round(x), y: Math.round(y), width: Math.round(w), height: Math.round(h) };
}

function applyWindowPrefs(s = currentSettings()) {
  if (!win || win.isDestroyed()) return;
  try {
    win.setAlwaysOnTop(s.alwaysOnTop !== false);
  } catch {
    // Optional on some Linux WMs.
  }
  try {
    win.setOpacity(clampOpacity(s.opacity));
  } catch {
    // Opacity requires compositor support on Linux.
  }
}

function applyClickThrough(enabled) {
  clickThroughActive = Boolean(enabled);
  if (win && !win.isDestroyed()) {
    try {
      win.setIgnoreMouseEvents(clickThroughActive, { forward: true });
    } catch {
      try {
        win.setIgnoreMouseEvents(clickThroughActive);
      } catch {
        // Unsupported on this window manager.
      }
    }
  }
  updateTrayMenu();
  sendWindowStatus();
  return clickThroughActive;
}

function applyMiniHud(enabled) {
  const flag = Boolean(enabled);
  if (!win || win.isDestroyed()) {
    miniHudActive = flag;
    return miniHudActive;
  }
  if (flag) {
    if (!miniHudActive) {
      normalBounds = win.getBounds();
    }
    miniHudActive = true;
    const base = normalBounds || win.getBounds();
    const wa = screen.getDisplayMatching(base).workArea;
    try {
      win.setMinimumSize(MINI_HUD_MIN_SIZE.width, MINI_HUD_MIN_SIZE.height);
    } catch {
      // Optional on some Linux WMs.
    }
    const target = clampBoundsToWorkArea(
      {
        x: base.x,
        y: base.y,
        width: Math.min(460, Math.max(MINI_HUD_MIN_SIZE.width, base.width)),
        height: MINI_HUD_HEIGHT,
      },
      wa,
    );
    win.setBounds(target);
  } else {
    miniHudActive = false;
    const restore = normalBounds || { ...win.getBounds(), width: 500, height: 780 };
    normalBounds = null;
    const wa = screen.getDisplayMatching(restore).workArea;
    try {
      win.setMinimumSize(NORMAL_MIN_SIZE.width, NORMAL_MIN_SIZE.height);
    } catch {
      // Optional on some Linux WMs.
    }
    win.setBounds(clampBoundsToWorkArea(restore, wa));
  }
  updateTrayMenu();
  sendWindowStatus();
  return miniHudActive;
}

function snapWindow(corner = 'top-right') {
  if (!win || win.isDestroyed()) return windowStatus();
  const bounds = win.getBounds();
  const wa = screen.getDisplayMatching(bounds).workArea;
  const w = Math.min(bounds.width, wa.width);
  const h = Math.min(bounds.height, wa.height);
  let x = bounds.x;
  let y = bounds.y;
  switch (String(corner || '').toLowerCase()) {
    case 'top-left':
      x = wa.x;
      y = wa.y;
      break;
    case 'top-right':
      x = wa.x + wa.width - w;
      y = wa.y;
      break;
    case 'bottom-left':
      x = wa.x;
      y = wa.y + wa.height - h;
      break;
    case 'bottom-right':
      x = wa.x + wa.width - w;
      y = wa.y + wa.height - h;
      break;
    case 'top-center':
      x = wa.x + Math.round((wa.width - w) / 2);
      y = wa.y;
      break;
    default:
      break;
  }
  const nextBounds = clampBoundsToWorkArea({ x, y, width: w, height: h }, wa);
  win.setBounds(nextBounds);
  sendWindowStatus();
  return { ...windowStatus(), corner, bounds: win.getBounds() };
}

function windowStatus() {
  const s = currentSettings();
  const supported = contentProtectionSupported();
  const enabled = s.contentProtection !== false;
  const active = Boolean(
    supported &&
      win &&
      !win.isDestroyed() &&
      (typeof win.isContentProtected === 'function' ? win.isContentProtected() : enabled),
  );
  return {
    platform: process.platform,
    contentProtection: { supported, enabled, active },
    hideFromTaskbar: s.hideFromTaskbar !== false,
    alwaysOnTop: s.alwaysOnTop !== false,
    opacity: clampOpacity(s.opacity),
    clickThrough: clickThroughActive,
    miniHud: miniHudActive,
    trayAvailable: Boolean(tray),
    visible: Boolean(win && !win.isDestroyed() && win.isVisible()),
    hotkey: s.hotkey || DEFAULT_HOTKEYS.answer,
    toggleHotkey: s.toggleHotkey || DEFAULT_HOTKEYS.toggle,
    hotkeys: s.hotkeys,
  };
}

function sendWindowStatus() {
  if (win && !win.isDestroyed()) {
    win.webContents.send('window:status', windowStatus());
  }
}

function updateTrayMenu() {
  if (!tray) return;
  const st = windowStatus();
  const cp = st.contentProtection;
  const items = [
    {
      label: st.visible ? 'Hide Ownora' : 'Show Ownora',
      click: () => toggleWindowVisibility(),
    },
    { type: 'separator' },
    {
      label: cp.supported ? 'Hide from screen share' : 'Hide from screen share (Win/macOS only)',
      type: 'checkbox',
      checked: cp.enabled,
      enabled: cp.supported,
      click: (menuItem) => {
        const next = { ...currentSettings(), contentProtection: Boolean(menuItem.checked) };
        saveJson(settingsFile(), next);
        applyContentProtection(next.contentProtection);
        updateTrayMenu();
        sendWindowStatus();
      },
    },
    {
      label: process.platform === 'darwin' ? 'Hide from Dock' : 'Hide from taskbar',
      type: 'checkbox',
      checked: st.hideFromTaskbar,
      click: (menuItem) => {
        const next = { ...currentSettings(), hideFromTaskbar: Boolean(menuItem.checked) };
        saveJson(settingsFile(), next);
        applyTaskbarVisibility(next.hideFromTaskbar);
        updateTrayMenu();
        sendWindowStatus();
      },
    },
    {
      label: 'Always on top',
      type: 'checkbox',
      checked: st.alwaysOnTop,
      click: (menuItem) => {
        const next = { ...currentSettings(), alwaysOnTop: Boolean(menuItem.checked) };
        saveJson(settingsFile(), next);
        applyWindowPrefs(next);
        updateTrayMenu();
        sendWindowStatus();
      },
    },
    {
      label: 'Click-through mode',
      type: 'checkbox',
      checked: st.clickThrough,
      click: (menuItem) => {
        applyClickThrough(Boolean(menuItem.checked));
      },
    },
    {
      label: 'Mini-HUD mode',
      type: 'checkbox',
      checked: st.miniHud,
      click: (menuItem) => {
        applyMiniHud(Boolean(menuItem.checked));
      },
    },
    { type: 'separator' },
    { label: 'Quit Ownora', click: () => app.quit() },
  ];
  tray.setContextMenu(Menu.buildFromTemplate(items));
}

function createTray() {
  if (tray) return;
  try {
    const iconPath = path.join(__dirname, 'renderer', 'tray.png');
    const size = process.platform === 'darwin' ? 18 : 16;
    const icon = nativeImage.createFromPath(iconPath).resize({ width: size, height: size });
    tray = new Tray(icon);
    tray.setToolTip('Ownora');
    tray.on('click', () => toggleWindowVisibility());
    updateTrayMenu();
  } catch {
    tray = null;
  }
}

function showWindow() {
  if (!win || win.isDestroyed()) return;
  win.show();
  win.focus();
  applyContentProtection(currentSettings().contentProtection);
  applyTaskbarVisibility(currentSettings().hideFromTaskbar);
  updateTrayMenu();
  sendWindowStatus();
}

function hideWindow() {
  if (!win || win.isDestroyed()) return;
  win.hide();
  updateTrayMenu();
  sendWindowStatus();
}

function toggleWindowVisibility() {
  if (!win || win.isDestroyed()) return;
  if (win.isVisible()) hideWindow();
  else showWindow();
}

function createWindow() {
  const s = currentSettings();
  const hideTaskbar = s.hideFromTaskbar !== false;
  win = new BrowserWindow({
    width: 500,
    height: 780,
    minWidth: NORMAL_MIN_SIZE.width,
    minHeight: NORMAL_MIN_SIZE.height,
    title: 'Ownora',
    frame: false,
    skipTaskbar: hideTaskbar,
    backgroundColor: '#0f1115',
    alwaysOnTop: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.setMenuBarVisibility(false);
  if (process.platform === 'darwin') {
    try {
      win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    } catch {
      // Optional on older macOS versions.
    }
  }
  applyContentProtection(s.contentProtection);
  applyTaskbarVisibility(hideTaskbar);
  applyWindowPrefs(s);
  if (clickThroughActive) {
    applyClickThrough(true);
  }
  win.on('show', () => {
    const cur = currentSettings();
    applyContentProtection(cur.contentProtection);
    applyTaskbarVisibility(cur.hideFromTaskbar);
    applyWindowPrefs(cur);
    try {
      win.setIgnoreMouseEvents(clickThroughActive, { forward: true });
    } catch {
      // Ignore on unsupported WMs.
    }
    updateTrayMenu();
  });
  win.on('hide', () => updateTrayMenu());
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.on('closed', () => { win = null; });
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildSelectionOverlayHtml() {
  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>
  html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: transparent; user-select: none; cursor: crosshair; }
  canvas { display: block; width: 100%; height: 100%; }
  .hint { position: fixed; top: 18px; left: 50%; transform: translateX(-50%); background: rgba(15,17,21,0.88); color: #e8ecf1; border: 1px solid rgba(52,211,153,0.45); border-radius: 999px; padding: 7px 14px; font: 600 12px/1.2 system-ui, sans-serif; pointer-events: none; letter-spacing: 0.01em; }
</style>
</head>
<body>
  <div class="hint">Drag to select coding problem &middot; Esc to cancel</div>
  <canvas id="c"></canvas>
  <script>
    const canvas = document.getElementById('c');
    const ctx = canvas.getContext('2d');
    const dpr = window.devicePixelRatio || 1;
    function resize() {
      canvas.width = Math.round(window.innerWidth * dpr);
      canvas.height = Math.round(window.innerHeight * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      draw(null);
    }
    let start = null;
    let current = null;
    let done = false;
    function rectOf(a, b) {
      const x = Math.min(a.x, b.x);
      const y = Math.min(a.y, b.y);
      const width = Math.abs(b.x - a.x);
      const height = Math.abs(b.y - a.y);
      return { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) };
    }
    function draw(rect) {
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.32)';
      ctx.fillRect(0, 0, window.innerWidth, window.innerHeight);
      if (rect && rect.width > 1 && rect.height > 1) {
        ctx.clearRect(rect.x, rect.y, rect.width, rect.height);
        ctx.strokeStyle = '#34d399';
        ctx.lineWidth = 2;
        ctx.strokeRect(rect.x + 0.5, rect.y + 0.5, rect.width, rect.height);
        const label = rect.width + ' × ' + rect.height;
        ctx.font = '600 11px system-ui, sans-serif';
        const tw = ctx.measureText(label).width + 12;
        const lx = Math.min(window.innerWidth - tw - 4, Math.max(4, rect.x));
        const ly = rect.y >= 26 ? rect.y - 22 : rect.y + rect.height + 6;
        ctx.fillStyle = 'rgba(15,17,21,0.9)';
        ctx.fillRect(lx, ly, tw, 18);
        ctx.fillStyle = '#34d399';
        ctx.fillText(label, lx + 6, ly + 13);
      }
    }
    function cancel() {
      if (done) return;
      done = true;
      document.title = 'OWNORA_CANCEL';
    }
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') cancel();
    });
    window.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      cancel();
    });
    window.addEventListener('mousedown', (e) => {
      if (e.button !== 0 || done) return;
      start = { x: e.clientX, y: e.clientY };
      current = start;
      draw(rectOf(start, current));
    });
    window.addEventListener('mousemove', (e) => {
      if (!start || done) return;
      current = { x: e.clientX, y: e.clientY };
      draw(rectOf(start, current));
    });
    window.addEventListener('mouseup', (e) => {
      if (!start || done) return;
      current = { x: e.clientX, y: e.clientY };
      const r = rectOf(start, current);
      start = null;
      if (r.width < 8 || r.height < 8) {
        cancel();
        return;
      }
      done = true;
      document.title = 'OWNORA_SELECT:' + JSON.stringify(r);
    });
    window.addEventListener('resize', resize);
    resize();
  </script>
</body>
</html>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}

async function captureScreenRegion() {
  if (capturingRegion) return { canceled: true };
  capturingRegion = true;
  const wasVisible = Boolean(win && !win.isDestroyed() && win.isVisible());
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  let overlay = null;

  try {
    if (wasVisible) {
      win.hide();
      await delay(120);
    }

    const selection = await new Promise((resolve) => {
      let settled = false;
      const finish = (val) => {
        if (settled) return;
        settled = true;
        if (overlay && !overlay.isDestroyed()) {
          overlay.close();
        }
        resolve(val);
      };

      overlay = new BrowserWindow({
        x: display.bounds.x,
        y: display.bounds.y,
        width: display.bounds.width,
        height: display.bounds.height,
        frame: false,
        transparent: true,
        alwaysOnTop: true,
        skipTaskbar: true,
        resizable: false,
        movable: false,
        hasShadow: false,
        fullscreenable: false,
        webPreferences: {
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
        },
      });
      overlay.setMenuBarVisibility(false);
      try {
        overlay.setAlwaysOnTop(true, 'screen-saver');
      } catch {
        overlay.setAlwaysOnTop(true);
      }

      overlay.webContents.on('page-title-updated', (e, title) => {
        if (title === 'OWNORA_CANCEL') {
          e.preventDefault();
          finish(null);
        } else if (title.startsWith('OWNORA_SELECT:')) {
          e.preventDefault();
          try {
            const parsed = JSON.parse(title.slice('OWNORA_SELECT:'.length));
            if (parsed && parsed.width >= 8 && parsed.height >= 8) finish(parsed);
            else finish(null);
          } catch {
            finish(null);
          }
        }
      });

      overlay.webContents.on('before-input-event', (_e, input) => {
        if (input.type === 'keyDown' && input.key === 'Escape') {
          finish(null);
        }
      });

      overlay.on('closed', () => {
        finish(null);
      });

      overlay.loadURL(buildSelectionOverlayHtml()).catch(() => finish(null));
    });

    if (!selection) return { canceled: true };

    // Let the compositor clear the closed overlay before capturing pixels.
    await delay(90);

    const scaleFactor = display.scaleFactor || 1;
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: {
        width: Math.max(1, Math.round(display.size.width * scaleFactor)),
        height: Math.max(1, Math.round(display.size.height * scaleFactor)),
      },
    });
    if (!sources.length) {
      throw new Error('No screen source available for capture.');
    }
    const source = sources.find((src) => src.display_id === String(display.id)) || sources[0];
    const imgSize = source.thumbnail.getSize();
    const scaleX = imgSize.width / Math.max(1, display.bounds.width);
    const scaleY = imgSize.height / Math.max(1, display.bounds.height);
    const cropX = Math.max(0, Math.min(imgSize.width - 1, Math.round(selection.x * scaleX)));
    const cropY = Math.max(0, Math.min(imgSize.height - 1, Math.round(selection.y * scaleY)));
    const cropW = Math.max(1, Math.min(imgSize.width - cropX, Math.round(selection.width * scaleX)));
    const cropH = Math.max(1, Math.min(imgSize.height - cropY, Math.round(selection.height * scaleY)));
    const cropped = source.thumbnail.crop({ x: cropX, y: cropY, width: cropW, height: cropH });
    const png = cropped.toPNG();
    const croppedSize = cropped.getSize();
    return {
      ok: true,
      imageBase64: png.toString('base64'),
      mimeType: 'image/png',
      width: croppedSize.width,
      height: croppedSize.height,
    };
  } finally {
    if (overlay && !overlay.isDestroyed()) {
      overlay.close();
    }
    if (wasVisible && win && !win.isDestroyed()) {
      win.show();
      win.focus();
      applyContentProtection(currentSettings().contentProtection);
    }
    capturingRegion = false;
  }
}

function registerIpc() {
  ipcMain.handle('state:get', () => {
    const st = windowStatus();
    return {
      settings: currentSettings(),
      profile: currentProfile(),
      dataDir,
      contentProtection: st.contentProtection,
      windowStatus: st,
    };
  });

  ipcMain.handle('window:getContentProtection', () => windowStatus().contentProtection);

  ipcMain.handle('window:getStatus', () => windowStatus());

  ipcMain.handle('window:setContentProtection', (_e, enabled) => {
    const next = { ...currentSettings(), contentProtection: Boolean(enabled) };
    saveJson(settingsFile(), next);
    applyContentProtection(next.contentProtection);
    updateTrayMenu();
    sendWindowStatus();
    return windowStatus().contentProtection;
  });

  ipcMain.handle('window:setHideFromTaskbar', (_e, hide) => {
    const next = { ...currentSettings(), hideFromTaskbar: Boolean(hide) };
    saveJson(settingsFile(), next);
    applyTaskbarVisibility(next.hideFromTaskbar);
    updateTrayMenu();
    sendWindowStatus();
    return windowStatus();
  });

  ipcMain.handle('window:setClickThrough', (_e, enabled) => {
    applyClickThrough(enabled);
    return windowStatus();
  });

  ipcMain.handle('window:setMiniHud', (_e, enabled) => {
    applyMiniHud(enabled);
    return windowStatus();
  });

  ipcMain.handle('window:snap', (_e, corner) => snapWindow(corner));

  ipcMain.handle('window:hide', () => {
    hideWindow();
    return windowStatus();
  });

  ipcMain.handle('window:show', () => {
    showWindow();
    return windowStatus();
  });

  ipcMain.handle('window:setOpacity', (_e, value) => {
    const next = { ...currentSettings(), opacity: clampOpacity(value) };
    saveJson(settingsFile(), next);
    applyWindowPrefs(next);
    sendWindowStatus();
    return windowStatus();
  });

  ipcMain.handle('window:quit', () => {
    app.quit();
    return true;
  });

  ipcMain.handle('app:openExternal', async (_e, url) => {
    const allowed = [
      'https://github.com/ganeshkrishnareddy/ownora',
      'https://buymeacoffee.com/pganeshkrik',
      'https://ownora.online',
      'https://ollama.com/download',
      'https://www.python.org/downloads',
    ];
    if (typeof url === 'string' && allowed.some((prefix) => url === prefix || url.startsWith(`${prefix}/`))) {
      await shell.openExternal(url);
      return { ok: true };
    }
    return { ok: false, error: 'Blocked external URL.' };
  });

  ipcMain.handle('settings:save', (_e, partial) => {
    const prev = currentSettings();
    const next = normalizeSettings(partial || {}, prev);
    next.sttUrl = normalizeSttUrl(next.sttUrl);
    next.contentProtection = next.contentProtection !== false;
    next.hideFromTaskbar = next.hideFromTaskbar !== false;
    next.alwaysOnTop = next.alwaysOnTop !== false;
    next.opacity = clampOpacity(next.opacity);
    if (!['low', 'normal', 'high'].includes(next.sensitivity)) next.sensitivity = 'normal';
    saveJson(settingsFile(), next);
    thinkingCache.clear();
    applyContentProtection(next.contentProtection);
    applyTaskbarVisibility(next.hideFromTaskbar);
    applyWindowPrefs(next);
    registerHotkeys(next);
    updateTrayMenu();
    sendWindowStatus();
    return next;
  });

  ipcMain.handle('profile:save', (_e, partial) => {
    const next = { ...currentProfile(), ...(partial || {}) };
    saveJson(profileFile(), next);
    return next;
  });

  ipcMain.handle('models:list', async (_e, partial) => {
    const s = { ...currentSettings(), ...(partial || {}) };
    return listModels({ provider: s.provider, baseUrl: s.baseUrl });
  });

  ipcMain.handle('ats:analyze', (_e, { resume, jobDescription }) => analyzeAts(resume, jobDescription));

  // Setup wizard IPCs.
  ipcMain.handle('setup:detect', async () => {
    const s = currentSettings();
    const hw = await detectHardware();
    const rec = hw && hw.recommendedModel
      ? null
      : recommendModel(hw?.ramGB || 8, Boolean(hw?.hasGpu));
    const ollamaExe = findOllamaExe();
    const ollamaInstalled = Boolean(ollamaExe);
    const base = normalizeBase('ollama', s.baseUrl);
    let ollamaReachable = false;
    let models = [];
    try {
      models = await listModels({ provider: 'ollama', baseUrl: base });
      ollamaReachable = true;
    } catch {
      try {
        const res = await fetch(`${base}/api/version`, { signal: AbortSignal.timeout(2000) });
        ollamaReachable = res.ok;
      } catch {
        ollamaReachable = false;
      }
    }
    const install = ollamaInstallCommand(process.platform);
    const sttExe = findSttExe();
    const sttInstalled = Boolean(sttExe);
    const sttTarget = s.sttUrl ? normalizeSttUrl(s.sttUrl) : 'http://127.0.0.1:8000/v1';
    let sttReachable = false;
    try {
      const origin = new URL(sttTarget).origin;
      const sr = await fetch(`${origin}/health`, { signal: AbortSignal.timeout(1500) });
      sttReachable = sr.ok;
    } catch {
      sttReachable = false;
    }
    return {
      ...hw,
      ...(rec ? { recommendedModel: rec.model, reason: rec.reason, candidates: rec.candidates } : {}),
      ollamaInstalled,
      ollamaExe,
      ollamaReachable,
      sttInstalled,
      sttExe,
      sttReachable,
      models,
      install,
      baseUrl: base,
    };
  });

  ipcMain.handle('setup:installWhisper', async (event) => {
    const sender = event.sender;
    const emit = (payload) => {
      if (!sender.isDestroyed()) sender.send('setup:whisperProgress', payload);
    };
    const existing = findSttExe();
    if (existing) {
      const next = { ...currentSettings(), sttUrl: currentSettings().sttUrl || 'http://127.0.0.1:8000/v1' };
      saveJson(settingsFile(), next);
      services.ensureStt(sttEndpoint(next.sttUrl)).catch(() => {});
      emit({ status: 'Whisper is already installed.', done: true, ok: true });
      return { ok: true, alreadyInstalled: true, sttUrl: next.sttUrl };
    }

    const candidates = process.platform === 'win32'
      ? [['python', ['-m', 'pip', 'install', 'faster-whisper-server', 'av<19']], ['py', ['-3', '-m', 'pip', 'install', 'faster-whisper-server', 'av<19']]]
      : [['python3', ['-m', 'pip', 'install', 'faster-whisper-server', 'av<19']], ['python', ['-m', 'pip', 'install', 'faster-whisper-server', 'av<19']]];

    emit({ status: 'Installing Whisper speech-to-text (faster-whisper-server)...', done: false });
    for (const [cmd, args] of candidates) {
      const res = await new Promise((resolve) => {
        let out = '';
        let spawned = false;
        try {
          const child = spawn(cmd, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
          child.once('spawn', () => { spawned = true; });
          child.stdout?.on('data', (d) => {
            const line = d.toString().trim().split(/\r?\n/).pop();
            if (line) emit({ status: line.slice(0, 120), done: false });
          });
          child.stderr?.on('data', (d) => {
            const line = d.toString().trim().split(/\r?\n/).pop();
            if (line) out = line.slice(0, 180);
          });
          child.once('error', () => resolve({ ok: false, missing: true }));
          child.once('close', (code) => resolve({ ok: code === 0, code, detail: out }));
        } catch {
          resolve({ ok: false, missing: !spawned });
        }
      });
      if (res.missing) continue;
      if (res.ok) {
        const next = { ...currentSettings(), sttUrl: 'http://127.0.0.1:8000/v1', sttModel: currentSettings().sttModel || 'whisper-1' };
        saveJson(settingsFile(), next);
        services.ensureStt(sttEndpoint(next.sttUrl)).catch(() => {});
        emit({ status: 'Whisper installed and configured.', done: true, ok: true });
        return { ok: true, sttUrl: next.sttUrl };
      }
      const msg = `Whisper install failed (exit ${res.code}). ${res.detail || ''}`.trim();
      emit({ status: msg, done: true, ok: false, error: msg });
      return { ok: false, error: msg };
    }

    const msg = 'Python 3 is required for local Whisper speech-to-text. Install Python 3 from python.org/downloads, then click Install Whisper again.';
    emit({ status: msg, done: true, ok: false, error: msg, needsPython: true });
    return { ok: false, needsPython: true, error: msg };
  });

  ipcMain.handle('setup:installOllama', async () => {
    const install = ollamaInstallCommand(process.platform);
    const downloadUrl = install?.url || 'https://ollama.com/download';

    if (process.platform === 'win32') {
      const result = await new Promise((resolve) => {
        let settled = false;
        const done = (val) => {
          if (settled) return;
          settled = true;
          resolve(val);
        };
        try {
          const child = spawn('winget', ['install', '-e', '--id', 'Ollama.Ollama'], {
            stdio: 'ignore',
            windowsHide: false,
            detached: true,
          });
          child.once('error', () => done({ ok: false }));
          child.once('spawn', () => {
            child.unref?.();
            done({
              ok: true,
              method: 'winget',
              command: 'winget install -e --id Ollama.Ollama',
              url: downloadUrl,
              description: install?.description || 'Installing Ollama via winget.',
            });
          });
        } catch {
          done({ ok: false });
        }
      });
      if (result.ok) return result;
      try {
        await shell.openExternal(downloadUrl);
      } catch {
        // Ignore if browser cannot be opened.
      }
      return {
        ok: true,
        method: 'browser',
        command: install?.command || 'winget install -e --id Ollama.Ollama',
        url: downloadUrl,
        description: 'Opened the Ollama download page.',
      };
    }

    try {
      await shell.openExternal(downloadUrl);
    } catch {
      // Ignore if browser cannot be opened.
    }
    return {
      ok: true,
      method: 'browser',
      command: install?.command || '',
      url: downloadUrl,
      description: install?.description || 'Opened the Ollama download page.',
    };
  });

  ipcMain.handle('setup:pullModel', (event, payload) => {
    const s = currentSettings();
    const targetModel = String(payload?.model || '').trim();
    if (!targetModel) throw new Error('Missing model name.');
    const base = normalizeBase('ollama', payload?.baseUrl || s.baseUrl);
    if (pullController) {
      try { pullController.abort(); } catch { /* ignore */ }
    }
    const ctrl = new AbortController();
    pullController = ctrl;
    const sender = event.sender;
    const sendProgress = (data) => {
      if (!sender.isDestroyed()) sender.send('setup:progress', { model: targetModel, ...data });
    };

    (async () => {
      try {
        const ready = await services.ensureOllama(base);
        if (!ready.ok) throw new Error(ready.error);
        await pullOllamaModel({
          baseUrl: base,
          model: targetModel,
          signal: ctrl.signal,
          onProgress: (p) => {
            sendProgress({
              status: p?.status || 'Downloading...',
              completed: Number(p?.completed) || 0,
              total: Number(p?.total) || 0,
              percent: Number(p?.percent) || 0,
              done: false,
              error: null,
            });
          },
        });
        sendProgress({ status: 'Complete', completed: 0, total: 0, percent: 100, done: true, error: null });
      } catch (err) {
        const message = err?.name === 'AbortError' ? 'Canceled' : String(err?.message || err);
        sendProgress({ status: message, completed: 0, total: 0, percent: 0, done: true, error: message });
      } finally {
        if (pullController === ctrl) pullController = null;
      }
    })();

    return { ok: true };
  });

  ipcMain.handle('setup:abortPull', () => {
    if (pullController) {
      try { pullController.abort(); } catch { /* ignore */ }
      pullController = null;
    }
    return true;
  });

  // Instant conversational fillers.
  ipcMain.handle('coach:fillers', (_e, payload) => {
    const question = String(payload?.question || '');
    const role = String(payload?.role || '');
    return getFillers(question, role);
  });

  // Local PDF / DOCX / TXT / MD resume import.
  ipcMain.handle('resume:importFile', async () => {
    const res = await dialog.showOpenDialog(win || undefined, {
      title: 'Import resume',
      properties: ['openFile'],
      filters: [
        { name: 'Resumes', extensions: ['pdf', 'docx', 'txt', 'md'] },
        { name: 'All files', extensions: ['*'] },
      ],
    });
    if (res.canceled || !res.filePaths?.length) {
      return { canceled: true };
    }
    return extractResumeText(res.filePaths[0]);
  });

  // Local coding screenshot helper (vision).
  ipcMain.handle('vision:captureRegion', () => captureScreenRegion());

  ipcMain.handle('vision:start', (event, payload) => {
    const { id, imageBase64, mimeType, prompt, model } = payload || {};
    if (!id) throw new Error('Missing request id.');
    if (!imageBase64) throw new Error('Missing image data.');
    const settings = currentSettings();
    const targetModel = String(model || settings.visionModel || settings.model || '').trim();
    const targetPrompt = String(prompt || '').trim() || buildVisionPrompt();
    const ctrl = new AbortController();
    visionControllers.set(id, ctrl);
    const sender = event.sender;

    (async () => {
      try {
        if (settings.provider === 'ollama') {
          const ready = await services.ensureOllama(normalizeBase('ollama', settings.baseUrl));
          if (!ready.ok) throw new Error(ready.error);
        }
        const text = await streamVisionChat({
          provider: settings.provider,
          baseUrl: settings.baseUrl,
          model: targetModel,
          imageBase64,
          mimeType: mimeType || 'image/png',
          prompt: targetPrompt,
          maxTokens: Math.max(650, Number(settings.maxTokens) || 350),
          temperature: 0.2,
          signal: ctrl.signal,
          onDelta: (delta) => {
            if (!sender.isDestroyed()) sender.send('vision:chunk', { id, text: delta });
          },
        });
        if (!sender.isDestroyed()) sender.send('vision:done', { id, text });
      } catch (err) {
        const message = err?.name === 'AbortError' ? 'Stopped' : String(err?.message || err);
        if (!sender.isDestroyed()) sender.send('vision:error', { id, message });
      } finally {
        visionControllers.delete(id);
      }
    })();

    return { ok: true };
  });

  ipcMain.handle('vision:abort', (_e, id) => {
    const ctrl = visionControllers.get(id);
    if (ctrl) ctrl.abort();
    return true;
  });

  ipcMain.handle('chat:start', (event, { id, task, params }) => {
    if (!id) throw new Error('Missing request id.');
    const settings = currentSettings();
    const profile = currentProfile();
    const messages = buildMessages(task, params || {}, profile);
    const ctrl = new AbortController();
    controllers.set(id, ctrl);
    const sender = event.sender;

    (async () => {
      try {
        // Start Ollama first when it is installed on this computer and not running.
        if (settings.provider === 'ollama') {
          const ready = await services.ensureOllama(normalizeBase('ollama', settings.baseUrl));
          if (!ready.ok) throw new Error(ready.error);
        }
        // Reasoning models can think for thousands of tokens before they answer.
        // For low latency, turn thinking off unless the user enabled it.
        let think;
        if (settings.provider === 'ollama' && settings.thinking !== true) {
          const key = `${settings.baseUrl}|${settings.model}`;
          let canThink = thinkingCache.get(key);
          if (canThink === undefined) {
            canThink = await supportsThinking({ baseUrl: settings.baseUrl, model: settings.model });
            thinkingCache.set(key, canThink);
          }
          if (canThink) think = false;
        }
        const text = await streamChat({
          provider: settings.provider,
          baseUrl: settings.baseUrl,
          model: settings.model,
          temperature: settings.temperature,
          maxTokens: settings.maxTokens,
          think,
          messages,
          signal: ctrl.signal,
          onDelta: (delta) => {
            if (!sender.isDestroyed()) sender.send('chat:chunk', { id, text: delta });
          },
        });
        if (!sender.isDestroyed()) sender.send('chat:done', { id, text });
      } catch (err) {
        const message = err?.name === 'AbortError' ? 'Stopped' : String(err?.message || err);
        if (!sender.isDestroyed()) sender.send('chat:error', { id, message });
      } finally {
        controllers.delete(id);
      }
    })();
    return { ok: true };
  });

  ipcMain.handle('chat:abort', (_e, id) => {
    const ctrl = controllers.get(id);
    if (ctrl) ctrl.abort();
    return true;
  });

  ipcMain.handle('stt:transcribe', async (_e, { base64, mime }) => {
    const settings = currentSettings();
    const target = sttEndpoint(settings.sttUrl);
    const ready = await services.ensureStt(target);
    if (!ready.ok) throw new Error(ready.error);
    const buf = Buffer.from(String(base64 || ''), 'base64');
    const type = mime || 'audio/webm';
    const ext = /wav/.test(type) ? 'wav' : /ogg/.test(type) ? 'ogg' : 'webm';
    const form = new FormData();
    form.append('file', new Blob([buf], { type }), `audio.${ext}`);
    form.append('model', settings.sttModel || 'whisper-1');
    let res;
    try {
      res = await fetch(target, { method: 'POST', body: form, signal: AbortSignal.timeout(60000) });
    } catch (err) {
      if (err?.name === 'TimeoutError') throw new Error('The speech-to-text server took too long to answer.');
      throw new Error(`Cannot reach the speech-to-text server at ${target}. Check that the server is running and the URL in Settings is right.`);
    }
    if (!res.ok) {
      const detail = (await res.text().catch(() => '')).slice(0, 200);
      throw new Error(`Speech-to-text failed (${res.status}). ${detail}`.trim());
    }
    let json;
    try {
      json = await res.json();
    } catch {
      throw new Error('The speech-to-text server did not send a valid answer. Check the URL in Settings.');
    }
    return { text: String(json.text || '').trim() };
  });

  ipcMain.handle('career:match', async (_e, payload) => {
    const s = currentSettings();
    const profile = loadJson(profileFile(), { resume: '', jd: '' });
    const url = String(payload?.url || '').trim();
    const resume = payload?.resume !== undefined ? String(payload.resume || '') : String(profile.resume || '');
    const firecrawlKey = payload?.firecrawlKey !== undefined
      ? String(payload.firecrawlKey || '').trim()
      : String(s.firecrawlKey || '').trim();
    return matchCareerPage({ url, resume, firecrawlKey });
  });

  ipcMain.handle('sessions:list', () => loadJson(sessionsFile(), []));

  ipcMain.handle('sessions:save', (_e, itemInput) => {
    const list = loadJson(sessionsFile(), []);
    const item = { ...itemInput, id: itemInput.id || randomUUID(), date: itemInput.date || new Date().toISOString() };
    const index = list.findIndex((x) => x.id === item.id);
    if (index >= 0) list[index] = item;
    else list.unshift(item);
    saveJson(sessionsFile(), list.slice(0, 100));
    return item;
  });

  ipcMain.handle('sessions:delete', (_e, id) => {
    const list = loadJson(sessionsFile(), []).filter((x) => x.id !== id);
    saveJson(sessionsFile(), list);
    return true;
  });

  ipcMain.handle('sessions:export', async (_e, payload) => {
    const fmt = String(payload?.format || 'md').toLowerCase() === 'csv' ? 'csv' : 'md';
    const sessionId = payload?.sessionId || '';
    const all = loadJson(sessionsFile(), []);
    const items = sessionId ? all.filter((x) => x.id === sessionId) : all;
    const content = fmt === 'csv' ? formatSessionsCsv(items) : formatSessionsMarkdown(items);
    const defaultName = sessionId
      ? `ownora-session.${fmt}`
      : `ownora-sessions.${fmt}`;
    const res = await dialog.showSaveDialog(win || undefined, {
      title: fmt === 'csv' ? 'Export sessions (CSV)' : 'Export sessions (Markdown)',
      defaultPath: defaultName,
      filters: fmt === 'csv'
        ? [{ name: 'CSV', extensions: ['csv'] }]
        : [{ name: 'Markdown', extensions: ['md'] }],
    });
    if (res.canceled || !res.filePath) {
      return { canceled: true };
    }
    fs.writeFileSync(res.filePath, content, 'utf8');
    return { ok: true, filePath: res.filePath };
  });
}

app.whenReady().then(() => {
  dataDir = app.getPath('userData');
  services = createServices({ dataDir });
  try {
    session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
      callback(permission === 'media' || permission === 'display-capture' || permission === 'clipboard-sanitized-write');
    });
  } catch {
    // Permission handler is optional.
  }
  // Let the page capture this computer's sound output (Windows system audio, "loopback").
  // Windows needs a video source in the reply, so we pass the first screen; the page
  // switches the video track off and only uses the audio track.
  try {
    session.defaultSession.setDisplayMediaRequestHandler(
      async (_request, callback) => {
        let answered = false;
        const reply = (streams) => {
          if (answered) return;
          answered = true;
          try { callback(streams); } catch { /* the request was already cancelled */ }
        };
        try {
          if (process.platform !== 'win32') return reply({});
          const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
          if (!sources.length) return reply({});
          reply({ video: sources[0], audio: 'loopback' });
        } catch {
          reply({});
        }
      },
      { useSystemPicker: false },
    );
  } catch {
    // Older Electron versions without this handler still work for mic input.
  }
  registerIpc();
  registerHotkeys(currentSettings());
  createWindow();
  createTray();
  warmLocalServices();
});

// Start local servers in the background as soon as Ownora opens, so they are
// ready before the user needs them.
function warmLocalServices() {
  const s = currentSettings();
  if (s.provider === 'ollama') {
    services.ensureOllama(normalizeBase('ollama', s.baseUrl)).catch(() => {});
  }
  if (s.sttUrl) {
    try {
      services.ensureStt(sttEndpoint(s.sttUrl)).catch(() => {});
    } catch {
      // The URL message shows when the user needs speech-to-text.
    }
  }
}

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  if (pullController) {
    try { pullController.abort(); } catch { /* ignore */ }
    pullController = null;
  }
  for (const ctrl of controllers.values()) {
    try { ctrl.abort(); } catch { /* ignore */ }
  }
  for (const ctrl of visionControllers.values()) {
    try { ctrl.abort(); } catch { /* ignore */ }
  }
  if (tray) {
    tray.destroy();
    tray = null;
  }
});
app.on('window-all-closed', () => app.quit());
