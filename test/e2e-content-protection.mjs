// End-to-end QA test for Ownora's frameless header, screen-share capture protection,
// taskbar/Dock hiding (skipTaskbar / WS_EX_TOOLWINDOW), system tray, always-on-top,
// opacity slider, hide/show cycle, ATS check, and responsive layout.
//
// Usage: node test/e2e-content-protection.mjs [--repeat=N]

import assert from 'node:assert/strict';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const electronExe = require('electron');
const run = promisify(execFile);

const repeatArg = process.argv.find((a) => a.startsWith('--repeat='));
const REPEAT = Math.max(1, Number(repeatArg ? repeatArg.split('=')[1] : 1) || 1);

const PORT = 9233;
const WDA_NONE = 0;
const WDA_EXCLUDEFROMCAPTURE = 17; // 0x00000011
const WS_EX_TOPMOST = 0x00000008;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

async function waitForPage(timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      const list = await res.json();
      const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) return page;
    } catch {
      // app still starting
    }
    await sleep(200);
  }
  throw new Error(`Timed out waiting for CDP page on port ${PORT}`);
}

// Enumerates top-level windows belonging to pid (finds WS_EX_TOOLWINDOW windows too,
// where Process.MainWindowHandle often returns 0).
async function getWin32Window(pid, expectedHwnd = 0) {
  if (process.platform !== 'win32') return null;
  const ps = `
Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public class WinInfo {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr hWnd);
  [DllImport("user32.dll", SetLastError = true)] public static extern bool GetWindowDisplayAffinity(IntPtr hWnd, out uint dwAffinity);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
  [DllImport("user32.dll")] public static extern long GetWindowLongPtr(IntPtr hWnd, int nIndex);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, System.Text.StringBuilder sb, int maxCount);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
  public static IntPtr FindMain(uint targetPid, IntPtr hint) {
    if (hint != IntPtr.Zero && IsWindow(hint)) return hint;
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, l) => {
      uint p = 0; GetWindowThreadProcessId(h, out p);
      if (p != targetPid) return true;
      var sb = new System.Text.StringBuilder(128);
      GetWindowText(h, sb, 128);
      if (sb.ToString() == "Ownora" && IsWindowVisible(h)) { found = h; return false; }
      if (found == IntPtr.Zero && IsWindowVisible(h)) {
        RECT r; GetWindowRect(h, out r);
        if ((r.Right - r.Left) >= 300 && (r.Bottom - r.Top) >= 300) found = h;
      }
      return true;
    }, IntPtr.Zero);
    return found;
  }
}
"@
$h = [WinInfo]::FindMain(${pid}, [IntPtr]${expectedHwnd})
if ($h -eq [IntPtr]::Zero) { throw "Window not found for PID ${pid}" }
[uint32]$aff = 0
$ok = [WinInfo]::GetWindowDisplayAffinity($h, [ref]$aff)
$vis = [WinInfo]::IsWindowVisible($h)
$ex = [WinInfo]::GetWindowLongPtr($h, -20)
$r = New-Object WinInfo+RECT
[void][WinInfo]::GetWindowRect($h, [ref]$r)
Write-Output ("HWND=" + $h + ";OK=" + $ok + ";AFF=" + $aff + ";VIS=" + $vis + ";EX=" + $ex + ";RECT=" + $r.Left + "," + $r.Top + "," + $r.Right + "," + $r.Bottom)
`;
  const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps]);
  const line = stdout.trim().split(/\r?\n/).pop() || '';
  const m = line.match(/HWND=(-?\d+);OK=(True|False);AFF=(\d+);VIS=(True|False);EX=(-?\d+);RECT=(-?\d+),(-?\d+),(-?\d+),(-?\d+)/);
  if (!m) throw new Error(`Unexpected Win32 output: ${stdout}`);
  const exStyle = Number(m[5]);
  return {
    hwnd: Number(m[1]),
    ok: m[2] === 'True',
    affinity: Number(m[3]),
    visible: m[4] === 'True',
    exStyle,
    topmost: (exStyle & WS_EX_TOPMOST) !== 0,
    rect: { left: Number(m[6]), top: Number(m[7]), right: Number(m[8]), bottom: Number(m[9]) },
  };
}

// Queries the real Windows 11 taskbar (Shell_TrayWnd) via UIAutomation to verify whether
// a running button matching "Ownora" is present on the taskbar.
async function isOwnoraOnTaskbar() {
  if (process.platform !== 'win32') return null;
  const ps = `
Add-Type -AssemblyName UIAutomationClient
$root = [System.Windows.Automation.AutomationElement]::RootElement
$cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ClassNameProperty, "Shell_TrayWnd")
$tray = $root.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond)
if (-not $tray) { Write-Output "FOUND=False"; exit 0 }
$bcond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button)
$btns = $tray.FindAll([System.Windows.Automation.TreeScope]::Descendants, $bcond)
$found = $false
foreach ($b in $btns) {
  $n = $b.Current.Name
  if ($n -and $n -match 'Ownora|Electron') { $found = $true; break }
}
Write-Output ("FOUND=" + $found)
`;
  const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps]);
  return /FOUND=True/i.test(stdout);
}

async function waitForTaskbar(expected, timeoutMs = 4000) {
  const start = Date.now();
  let last = null;
  while (Date.now() - start < timeoutMs) {
    last = await isOwnoraOnTaskbar();
    if (last === expected) return last;
    await sleep(150);
  }
  return last;
}

async function waitForWin(pid, hwnd, pred, timeoutMs = 4000) {
  const start = Date.now();
  let last = null;
  while (Date.now() - start < timeoutMs) {
    try {
      last = await getWin32Window(pid, hwnd);
      if (pred(last)) return last;
    } catch {
      // retry until window exists
    }
    await sleep(120);
  }
  return last;
}

async function captureCenterSignature(rect) {
  const cx = Math.max(0, Math.round((rect.left + rect.right) / 2 - 40));
  const cy = Math.max(0, Math.round((rect.top + rect.bottom) / 2 - 40));
  const ps = `
Add-Type -AssemblyName System.Drawing
$bmp = New-Object System.Drawing.Bitmap(80, 80)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen(${cx}, ${cy}, 0, 0, $bmp.Size)
$sumR = 0L; $sumG = 0L; $sumB = 0L; $hash = 0L
for ($y = 0; $y -lt 80; $y += 4) {
  for ($x = 0; $x -lt 80; $x += 4) {
    $c = $bmp.GetPixel($x, $y)
    $sumR += $c.R; $sumG += $c.G; $sumB += $c.B
    $hash = ($hash * 31 + $c.R * 65536 + $c.G * 256 + $c.B) -band 0x7FFFFFFFL
  }
}
$g.Dispose(); $bmp.Dispose()
Write-Output ("R=" + $sumR + ";G=" + $sumG + ";B=" + $sumB + ";H=" + $hash)
`;
  const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps]);
  const line = stdout.trim().split(/\r?\n/).pop() || '';
  const m = line.match(/R=(\d+);G=(\d+);B=(\d+);H=(\d+)/);
  if (!m) throw new Error(`Unexpected capture output: ${stdout}`);
  return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), hash: Number(m[4]) };
}

async function runOnce(iter) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), `ownora-qa-${iter}-`));
  let passed = 0;
  let failed = 0;
  const check = (name, ok, detail = '') => {
    if (ok) {
      passed++;
      if (REPEAT === 1) console.log('PASS', name, detail ? `- ${detail}` : '');
    } else {
      failed++;
      console.log(`FAIL [run ${iter}]`, name, detail ? `- ${detail}` : '');
    }
  };

  const child = spawn(
    electronExe,
    ['.', `--remote-debugging-port=${PORT}`, `--user-data-dir=${userDataDir}`],
    { cwd: process.cwd(), stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let stderr = '';
  child.stderr.on('data', (d) => { stderr += d.toString(); });

  let cdp = null;
  let hwnd = 0;
  try {
    const page = await waitForPage();
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve);
      ws.addEventListener('error', () => reject(new Error('CDP connect failed')));
    });
    cdp = new Cdp(ws);
    await cdp.send('Runtime.enable');

    await cdp.eval(`new Promise((resolve) => {
      const t = setInterval(() => {
        if (document.querySelector('#dataDir')?.textContent) { clearInterval(t); resolve(true); }
      }, 50);
    })`);

    const isSupported = process.platform === 'win32' || process.platform === 'darwin';

    // 1. Defaults & tray
    const init = await cdp.eval(`(async () => {
      const s = await window.ownora.getState();
      const ws = await window.ownora.getWindowStatus();
      return {
        settings: s.settings,
        ws,
        pillText: document.querySelector('#btnShareShield').textContent,
        pillOff: document.querySelector('#btnShareShield').classList.contains('off'),
        cbCp: document.querySelector('#setContentProtection').checked,
        cbTb: document.querySelector('#setHideTaskbar').checked,
        cbTop: document.querySelector('#setAlwaysOnTop').checked,
        opVal: document.querySelector('#setOpacity').value,
      };
    })()`);
    check('Default settings enable share-hide, taskbar-hide, alwaysOnTop, opacity=1',
      init.settings.contentProtection === true &&
      init.settings.hideFromTaskbar === true &&
      init.settings.alwaysOnTop === true &&
      init.settings.opacity === 1,
      JSON.stringify({ cp: init.settings.contentProtection, tb: init.settings.hideFromTaskbar, top: init.settings.alwaysOnTop, op: init.settings.opacity }));
    check('System tray is available', init.ws.trayAvailable === true, String(init.ws.trayAvailable));
    check('IPC reports contentProtection active', init.ws.contentProtection.supported === isSupported && init.ws.contentProtection.active === isSupported);
    check('Header pill shows Share-hide: ON', init.pillText === 'Share-hide: ON' && !init.pillOff, init.pillText);
    check('Settings checkboxes match defaults', init.cbCp && init.cbTb && init.cbTop && init.opVal === '1');

    // 2. Real Win32 flags & Windows taskbar check (default state)
    if (process.platform === 'win32') {
      const w1 = await waitForWin(child.pid, 0, (w) => w.ok && w.visible && w.affinity === WDA_EXCLUDEFROMCAPTURE && w.topmost, 6000);
      hwnd = w1.hwnd;
      check('Win32 affinity is WDA_EXCLUDEFROMCAPTURE (17)', w1.ok && w1.affinity === WDA_EXCLUDEFROMCAPTURE, `aff=${w1.affinity}`);
      check('Win32 WS_EX_TOPMOST set (always on top)', w1.topmost === true, `exStyle=0x${w1.exStyle.toString(16)}`);
      const onBar1 = await waitForTaskbar(false, 2500);
      check('Ownora is hidden from Windows taskbar by default', onBar1 === false, `onTaskbar=${onBar1}`);
    }

    // 3. Toggle screen-share OFF via header pill & verify pixel diff on first run
    await cdp.eval(`document.querySelector('#btnShareShield').click()`);
    await sleep(250);
    const offState = await cdp.eval(`window.ownora.getWindowStatus()`);
    check('Header pill toggles share-hide OFF', offState.contentProtection.enabled === false && offState.contentProtection.active === false);
    if (process.platform === 'win32') {
      const wOff = await waitForWin(child.pid, hwnd, (w) => w.affinity === WDA_NONE);
      check('Win32 affinity drops to 0 when OFF', wOff.affinity === WDA_NONE, `aff=${wOff.affinity}`);
      const capOff = iter === 1 ? await captureCenterSignature(wOff.rect) : null;

      // Re-enable via Settings Save
      await cdp.eval(`(() => {
        document.querySelector('#tabs button[data-tab="settings"]').click();
        document.querySelector('#setContentProtection').checked = true;
        document.querySelector('#btnSaveSettings').click();
      })()`);
      const wOn = await waitForWin(child.pid, hwnd, (w) => w.affinity === WDA_EXCLUDEFROMCAPTURE);
      check('Settings Save restores affinity 17', wOn.affinity === WDA_EXCLUDEFROMCAPTURE, `aff=${wOn.affinity}`);

      if (iter === 1 && capOff) {
        await sleep(200);
        const capOn = await captureCenterSignature(wOn.rect);
        const diff = Math.abs(capOn.r - capOff.r) + Math.abs(capOn.g - capOff.g) + Math.abs(capOn.b - capOff.b) + (capOn.hash !== capOff.hash ? 1 : 0);
        check('Real screen capture differs between ON (hidden) and OFF (visible)', diff > 0, `on=${JSON.stringify(capOn)} off=${JSON.stringify(capOff)}`);
      }
    }

    // 4. Toggle hideFromTaskbar OFF -> ON (verified on real Windows taskbar)
    await cdp.eval(`window.ownora.setHideFromTaskbar(false)`);
    if (process.platform === 'win32') {
      const onBarOff = await waitForTaskbar(true, 4000);
      check('Windows taskbar shows Ownora when taskbar hide OFF', onBarOff === true, `onTaskbar=${onBarOff}`);
      await cdp.eval(`window.ownora.setHideFromTaskbar(true)`);
      const onBarOn = await waitForTaskbar(false, 4000);
      check('Windows taskbar hides Ownora again when taskbar hide ON', onBarOn === false, `onTaskbar=${onBarOn}`);
    }

    // 5. Opacity & alwaysOnTop persistence
    await cdp.eval(`window.ownora.saveSettings({ alwaysOnTop: false, opacity: 0.75 })`);
    const midSaved = JSON.parse(fs.readFileSync(path.join(userDataDir, 'settings.json'), 'utf8'));
    check('Opacity 0.75 persisted to settings.json', midSaved.opacity === 0.75, String(midSaved.opacity));
    if (process.platform === 'win32') {
      const wNoTop = await waitForWin(child.pid, hwnd, (w) => !w.topmost);
      check('Win32 clears WS_EX_TOPMOST when alwaysOnTop OFF', wNoTop.topmost === false);
      await cdp.eval(`window.ownora.saveSettings({ alwaysOnTop: true, opacity: 1 })`);
      const wTop = await waitForWin(child.pid, hwnd, (w) => w.topmost);
      check('Win32 restores WS_EX_TOPMOST when alwaysOnTop ON', wTop.topmost === true);
    }

    // 6. Hide to tray -> Show from tray keeps protection + topmost + taskbar hide intact
    await cdp.eval(`window.ownora.hideToTray()`);
    if (process.platform === 'win32') {
      const wHidden = await waitForWin(child.pid, hwnd, (w) => !w.visible);
      check('hideToTray hides Win32 window', wHidden.visible === false);
      await cdp.eval(`window.ownora.showWindow()`);
      const wShown = await waitForWin(child.pid, hwnd, (w) => w.visible && w.affinity === WDA_EXCLUDEFROMCAPTURE && w.topmost);
      const onBarAfter = await waitForTaskbar(false, 2500);
      check('showWindow restores visibility with affinity=17, topmost, and hidden taskbar button',
        wShown.visible && wShown.affinity === WDA_EXCLUDEFROMCAPTURE && wShown.topmost && onBarAfter === false);
    }

    // 7. ATS check tab works offline with no model
    await cdp.eval(`(async () => {
      document.querySelector('#tabs button[data-tab="resume"]').click();
      document.querySelector('#resumeInput').value = 'SKILLS JavaScript React Node.js SQL EXPERIENCE Built APIs improving speed by 40% EDUCATION CS';
      document.querySelector('#jdInput').value = 'Seeking JavaScript React SQL Docker engineer';
      document.querySelector('#btnAts').click();
    })()`);
    await sleep(250);
    const atsText = await cdp.eval(`document.querySelector('#atsResult').textContent`);
    check('ATS check computes match score offline', /ATS match score:\s*\d+\s*\/\s*100/.test(atsText), atsText.slice(0, 60));

    // 8. Frameless header responsive layout at 500x780 and 380x520
    for (const [w, h] of [[500, 780], [380, 520]]) {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
      await sleep(80);
      const layout = await cdp.eval(`(() => {
        const hdr = document.querySelector('header').getBoundingClientRect();
        const ids = ['btnShareShield', 'btnHideTray', 'btnQuitApp'];
        const inside = ids.every((id) => {
          const r = document.getElementById(id).getBoundingClientRect();
          return r.right <= hdr.right + 1 && r.left >= hdr.left - 1 && r.width > 0;
        });
        const quitRightGap = Math.round(hdr.right - document.getElementById('btnQuitApp').getBoundingClientRect().right);
        return { overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth, inside, quitRightGap };
      })()`);
      check(`Frameless header fits cleanly at ${w}x${h}`, !layout.overflow && layout.inside && layout.quitRightGap <= 16, JSON.stringify(layout));
    }

    // 9. settings.json persistence check
    const saved = JSON.parse(fs.readFileSync(path.join(userDataDir, 'settings.json'), 'utf8'));
    check('settings.json persists all overlay flags',
      saved.contentProtection === true && saved.hideFromTaskbar === true && saved.alwaysOnTop === true && saved.opacity === 1);

    // 10. Zero runtime exceptions
    check('No uncaught page exceptions', cdp.exceptions.length === 0, cdp.exceptions.join('; '));
    return { passed, failed, stderr };
  } catch (err) {
    if (stderr.trim()) console.error(`Electron stderr [run ${iter}]:`, stderr.trim());
    throw err;
  } finally {
    try { cdp?.ws?.close(); } catch { /* ignore */ }
    child.kill();
    await sleep(350);
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

let totalPassed = 0;
let totalFailed = 0;
for (let i = 1; i <= REPEAT; i++) {
  const res = await runOnce(i);
  totalPassed += res.passed;
  totalFailed += res.failed;
  console.log(`RUN ${i}/${REPEAT}: ${res.passed} passed, ${res.failed} failed`);
}
console.log(`\nTOTAL (${REPEAT} run${REPEAT > 1 ? 's' : ''}): ${totalPassed} passed, ${totalFailed} failed`);
assert.equal(totalFailed, 0);
