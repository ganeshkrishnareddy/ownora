// Starts the local servers Ownora uses: Ollama for answers and
// faster-whisper-server for speech-to-text. Ownora starts a server only when
// it is installed on this computer and is not running. Remote URLs are left
// alone.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DEFAULT_OLLAMA_URL = 'http://127.0.0.1:11434';
const STT_WHISPER_MODEL = 'base.en';

export function isLocalHost(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  return h === '127.0.0.1' || h === 'localhost' || h === '::1';
}

export function localEndpoint(rawUrl) {
  let u;
  try {
    u = new URL(String(rawUrl || '').trim());
  } catch {
    return null;
  }
  if (!isLocalHost(u.hostname)) return null;
  const port = Number(u.port) || (u.protocol === 'https:' ? 443 : 80);
  return { origin: u.origin, port };
}

function isFile(p) {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

function pathDirs(env, platform) {
  const raw = env.PATH || env.Path || '';
  const sep = platform === 'win32' ? ';' : ':';
  return String(raw).split(sep).filter(Boolean);
}

function pythonScriptDirs(base) {
  const dirs = [];
  try {
    for (const name of fs.readdirSync(base)) {
      if (/^python3\d+$/i.test(name)) dirs.push(path.join(base, name, 'Scripts'));
    }
  } catch {
    // The folder is not there.
  }
  return dirs;
}

export function findOllamaExe(env = process.env, platform = process.platform) {
  const exe = platform === 'win32' ? 'ollama.exe' : 'ollama';
  const dirs = [];
  if (platform === 'win32') {
    if (env.LOCALAPPDATA) dirs.push(path.join(env.LOCALAPPDATA, 'Programs', 'Ollama'));
    if (env.ProgramFiles) dirs.push(path.join(env.ProgramFiles, 'Ollama'));
    if (env['ProgramFiles(x86)']) dirs.push(path.join(env['ProgramFiles(x86)'], 'Ollama'));
  } else {
    dirs.push('/usr/local/bin', '/opt/homebrew/bin', '/usr/bin');
    if (platform === 'darwin') dirs.push('/Applications/Ollama.app/Contents/Resources');
  }
  return [...dirs, ...pathDirs(env, platform)].map((d) => path.join(d, exe)).find(isFile) || '';
}

export function findSttExe(env = process.env, platform = process.platform) {
  const exe = platform === 'win32' ? 'faster-whisper-server.exe' : 'faster-whisper-server';
  const dirs = [];
  if (platform === 'win32') {
    if (env.LOCALAPPDATA) dirs.push(...pythonScriptDirs(path.join(env.LOCALAPPDATA, 'Programs', 'Python')));
    if (env.APPDATA) dirs.push(...pythonScriptDirs(path.join(env.APPDATA, 'Python')));
  } else {
    dirs.push('/usr/local/bin', '/usr/bin', path.join(env.HOME || os.homedir(), '.local', 'bin'));
  }
  return [...dirs, ...pathDirs(env, platform)].map((d) => path.join(d, exe)).find(isFile) || '';
}

export function createServices({
  env = process.env,
  dataDir = '',
  fetchImpl = fetch,
  spawnImpl = spawn,
  platform = process.platform,
  pollMs = 400,
  ollamaWaitMs = 25000,
  sttWaitMs = 45000,
} = {}) {
  const jobs = new Map();

  async function reachable(url) {
    try {
      const res = await fetchImpl(url, { signal: AbortSignal.timeout(1500) });
      try { await res.body?.cancel?.(); } catch { /* ignore */ }
      return true;
    } catch {
      return false;
    }
  }

  async function waitFor(check, ms) {
    const end = Date.now() + ms;
    for (;;) {
      if (await check()) return true;
      if (Date.now() >= end) return false;
      await new Promise((r) => setTimeout(r, pollMs));
    }
  }

  function launch(exe, args, logName, extraEnv = {}) {
    let fd = 'ignore';
    if (dataDir) {
      try {
        const dir = path.join(dataDir, 'logs');
        fs.mkdirSync(dir, { recursive: true });
        fd = fs.openSync(path.join(dir, logName), 'a');
      } catch {
        fd = 'ignore';
      }
    }
    try {
      const child = spawnImpl(exe, args, {
        cwd: os.homedir(),
        env: { ...env, ...extraEnv },
        detached: true,
        windowsHide: true,
        stdio: ['ignore', fd, fd],
      });
      child.on?.('error', () => {});
      child.unref?.();
    } catch {
      // The check after launch reports the failure.
    } finally {
      if (typeof fd === 'number') {
        try { fs.closeSync(fd); } catch { /* ignore */ }
      }
    }
  }

  // One job per server: two quick requests must not start the server twice.
  function runOnce(key, fn) {
    if (jobs.has(key)) return jobs.get(key);
    const job = (async () => {
      try {
        return await fn();
      } catch (err) {
        return { ok: false, started: false, error: String(err?.message || err) };
      } finally {
        jobs.delete(key);
      }
    })();
    jobs.set(key, job);
    return job;
  }

  function ensureOllama(rawBase) {
    let base = String(rawBase || '').trim().replace(/\/+$/, '') || DEFAULT_OLLAMA_URL;
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(base)) base = 'http://' + base;
    if (!localEndpoint(base)) return Promise.resolve({ ok: true, started: false, remote: true });
    return runOnce(`ollama ${base}`, async () => {
      if (await reachable(`${base}/api/version`)) return { ok: true, started: false };
      const exe = findOllamaExe(env, platform);
      if (!exe) {
        return {
          ok: false,
          started: false,
          error: `Cannot reach the model server at ${base}. Install Ollama, or check the URL in Settings.`,
        };
      }
      launch(exe, ['serve'], 'ollama.log', { OLLAMA_KEEP_ALIVE: env.OLLAMA_KEEP_ALIVE || '30m' });
      if (await waitFor(() => reachable(`${base}/api/version`), ollamaWaitMs)) {
        return { ok: true, started: true };
      }
      return {
        ok: false,
        started: true,
        error: `Ownora started Ollama, but it did not answer at ${base} in time. Check the log file in the Ownora data folder.`,
      };
    });
  }

  function ensureStt(rawEndpoint) {
    const ep = localEndpoint(rawEndpoint);
    if (!ep) return Promise.resolve({ ok: true, started: false, remote: true });
    return runOnce(`stt ${ep.origin}`, async () => {
      if (await reachable(`${ep.origin}/health`)) return { ok: true, started: false };
      const exe = findSttExe(env, platform);
      if (!exe) {
        return {
          ok: false,
          started: false,
          error: `Cannot reach the speech-to-text server at ${ep.origin}. Install faster-whisper-server, or check the URL in Settings.`,
        };
      }
      launch(exe, [STT_WHISPER_MODEL, '--host', '127.0.0.1', '--port', String(ep.port)], 'stt.log');
      if (await waitFor(() => reachable(`${ep.origin}/health`), sttWaitMs)) {
        return { ok: true, started: true };
      }
      return {
        ok: false,
        started: true,
        error: `Ownora started the speech-to-text server, but it did not answer at ${ep.origin} in time. Check the log file in the Ownora data folder.`,
      };
    });
  }

  return { ensureOllama, ensureStt };
}
