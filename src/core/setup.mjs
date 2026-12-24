// Hardware detection, model recommendation, Ollama install guidance, and model pulling.
// Pure Node (zero external npm dependencies).

import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { normalizeBase } from './llm.mjs';

const execFileAsync = promisify(execFile);

export const MODEL_CANDIDATES = [
  {
    id: 'gemma4:e2b',
    model: 'gemma4:e2b',
    label: 'Gemma 4 E2B',
    size: '~2.5 GB',
    sizeGB: 2.5,
    minRamGB: 6,
    description: 'Fastest & lightest — best for <10 GB RAM or CPU-only laptops.',
  },
  {
    id: 'qwen3.5:4b',
    model: 'qwen3.5:4b',
    label: 'Qwen 3.5 4B',
    size: '~3.4 GB',
    sizeGB: 3.4,
    minRamGB: 10,
    description: 'Balanced speed and answer quality for 10–19 GB RAM or modest GPUs.',
  },
  {
    id: 'qwen3.5:9b',
    model: 'qwen3.5:9b',
    label: 'Qwen 3.5 9B',
    size: '~6.6 GB',
    sizeGB: 6.6,
    minRamGB: 20,
    description: 'Strongest reasoning — ideal for 20+ GB RAM or NVIDIA / 8 GB+ GPUs.',
  },
];

function cloneCandidates() {
  return MODEL_CANDIDATES.map((c) => ({ ...c }));
}

function isVirtualAdapter(name) {
  return /microsoft basic|remote display|parsec|virtual|citrix|vmware|hyper-v|vnc|rdp/i.test(String(name || ''));
}

function isDiscreteGpuName(name) {
  return /nvidia|geforce|rtx|gtx|quadro|tesla|radeon\s*(rx|pro|w\d|vii)|intel\s*arc/i.test(String(name || ''));
}

function isStrongGpuInfo(gpuInfo) {
  if (!gpuInfo || typeof gpuInfo !== 'object') return false;
  if (/nvidia|geforce|rtx|gtx|quadro|tesla/i.test(String(gpuInfo.gpuName || ''))) return true;
  if (typeof gpuInfo.vramGB === 'number' && gpuInfo.vramGB >= 8) return true;
  return false;
}

export function recommendModel(ramGB, hasGpu, gpuInfo = null) {
  const ram = Number.isFinite(Number(ramGB)) && Number(ramGB) > 0 ? Number(ramGB) : 0;
  const discrete = Boolean(hasGpu);
  const strongGpu = isStrongGpuInfo(gpuInfo);
  const candidates = cloneCandidates();

  if (ram >= 20 || strongGpu) {
    const picked = candidates[2];
    const reason = strongGpu && ram < 20
      ? `Detected ${gpuInfo.gpuName || 'an 8 GB+ / NVIDIA GPU'} — plenty of VRAM for ${picked.label}.`
      : `Detected ${ram} GB RAM — enough headroom for ${picked.label}.`;
    return { model: picked.model, label: picked.label, reason, candidates };
  }

  if (ram >= 10 || discrete) {
    const picked = candidates[1];
    const reason = ram >= 10
      ? `Detected ${ram} GB RAM${discrete ? ' with GPU acceleration' : ''} — ${picked.label} gives the best balance of speed and quality.`
      : `Detected discrete GPU with ${ram} GB RAM — ${picked.label} fits well with fast responses.`;
    return { model: picked.model, label: picked.label, reason, candidates };
  }

  const picked = candidates[0];
  return {
    model: picked.model,
    label: picked.label,
    reason: `Detected ${ram} GB RAM without a discrete GPU — ${picked.label} stays fast and light.`,
    candidates,
  };
}

async function runProbe(file, args, timeout = 2500) {
  try {
    const { stdout } = await execFileAsync(file, args, {
      timeout,
      windowsHide: true,
      maxBuffer: 512 * 1024,
    });
    return String(stdout || '').trim();
  } catch {
    return '';
  }
}

async function probeGpu(platform) {
  // 1. NVIDIA SMI works on Windows, Linux, and older macOS when drivers are installed.
  const nvsmi = await runProbe('nvidia-smi', ['--query-gpu=name,memory.total', '--format=csv,noheader,nounits']);
  if (nvsmi) {
    const line = nvsmi.split(/\r?\n/).map((l) => l.trim()).find(Boolean) || '';
    const [rawName, rawMem] = line.split(',').map((s) => s.trim());
    if (rawName) {
      const memMB = Number(rawMem);
      const vramGB = Number.isFinite(memMB) && memMB > 0 ? Math.round((memMB / 1024) * 10) / 10 : null;
      return { gpuName: rawName, vramGB, hasGpu: true, strongGpu: true };
    }
  }

  // 2. Windows CIM query.
  if (platform === 'win32') {
    const out = await runProbe('powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      'Get-CimInstance Win32_VideoController | Select-Object Name,AdapterRAM | ConvertTo-Json -Compress',
    ], 3500);
    if (out) {
      try {
        const parsed = JSON.parse(out);
        const list = (Array.isArray(parsed) ? parsed : [parsed]).filter((g) => g && g.Name && !isVirtualAdapter(g.Name));
        const discrete = list.find((g) => isDiscreteGpuName(g.Name));
        const best = discrete || list[0];
        if (best) {
          const ramBytes = Number(best.AdapterRAM);
          const vramGB = Number.isFinite(ramBytes) && ramBytes > 0
            ? Math.round((ramBytes / (1024 ** 3)) * 10) / 10
            : null;
          const hasGpu = Boolean(discrete);
          const strongGpu = /nvidia|geforce|rtx|gtx|quadro|tesla/i.test(best.Name) || (vramGB !== null && vramGB >= 8);
          return { gpuName: String(best.Name).trim(), vramGB, hasGpu, strongGpu };
        }
      } catch {
        // Ignore unparseable PowerShell output.
      }
    }
  }

  // 3. macOS system_profiler.
  if (platform === 'darwin') {
    const out = await runProbe('system_profiler', ['SPDisplaysDataType', '-json'], 3500);
    if (out) {
      try {
        const parsed = JSON.parse(out);
        const displays = parsed?.SPDisplaysDataType || [];
        const names = displays.map((d) => d.sppci_model || d._name).filter(Boolean);
        const discrete = names.find((n) => isDiscreteGpuName(n));
        const gpuName = discrete || names[0] || '';
        const isAppleSilicon = /apple m\d/i.test(gpuName);
        if (gpuName) {
          return {
            gpuName: String(gpuName).trim(),
            vramGB: null,
            hasGpu: Boolean(discrete),
            strongGpu: /nvidia|geforce|rtx|gtx/i.test(gpuName),
            unified: isAppleSilicon,
          };
        }
      } catch {
        // Ignore malformed JSON.
      }
    }
  }

  // 4. Linux lspci.
  if (platform === 'linux') {
    const out = await runProbe('lspci', [], 2500);
    if (out) {
      const lines = out
        .split(/\r?\n/)
        .filter((l) => /VGA compatible controller|3D controller|Display controller/i.test(l));
      const names = lines.map((l) => l.replace(/^[^:]+:\s*[^:]+:\s*/, '').trim()).filter(Boolean);
      const discrete = names.find((n) => isDiscreteGpuName(n));
      const gpuName = discrete || names[0] || '';
      if (gpuName) {
        return {
          gpuName,
          vramGB: null,
          hasGpu: Boolean(discrete),
          strongGpu: /nvidia|geforce|rtx|gtx|quadro|tesla/i.test(gpuName),
        };
      }
    }
  }

  return { gpuName: '', vramGB: null, hasGpu: false, strongGpu: false };
}

export async function detectHardware() {
  const platform = process.platform;
  const arch = process.arch;
  const ramGB = Math.round((os.totalmem() / (1024 ** 3)) * 10) / 10;
  const cpus = os.cpus() || [];
  const cpuCount = cpus.length || 1;
  const cpuModel = cpus[0]?.model?.trim() || 'Unknown CPU';

  let gpu = { gpuName: '', vramGB: null, hasGpu: false, strongGpu: false };
  try {
    gpu = await probeGpu(platform);
  } catch {
    // Graceful fallback if GPU probing fails unexpectedly.
  }

  const rec = recommendModel(ramGB, gpu.hasGpu, { gpuName: gpu.gpuName, vramGB: gpu.vramGB });

  return {
    ramGB,
    cpuCount,
    cpuModel,
    gpuName: gpu.gpuName,
    platform,
    arch,
    hasGpu: gpu.hasGpu,
    recommendedModel: rec.model,
    reason: rec.reason,
    candidates: rec.candidates,
  };
}

export function ollamaInstallCommand(platform = process.platform) {
  if (platform === 'win32') {
    return {
      platform: 'win32',
      command: 'winget install -e --id Ollama.Ollama',
      url: 'https://ollama.com/download/windows',
      description: 'Install Ollama with winget or download the Windows installer.',
    };
  }
  if (platform === 'darwin') {
    return {
      platform: 'darwin',
      command: 'brew install --cask ollama',
      url: 'https://ollama.com/download/mac',
      description: 'Install Ollama with Homebrew or download the macOS .dmg installer.',
    };
  }
  return {
    platform: platform || 'linux',
    command: 'curl -fsSL https://ollama.com/install.sh | sh',
    url: 'https://ollama.com/download/linux',
    description: 'Run the official Ollama install script in your terminal.',
  };
}

export async function pullOllamaModel({
  baseUrl,
  model,
  signal,
  onProgress,
  fetchImpl = fetch,
} = {}) {
  const name = String(model || '').trim();
  if (!name) throw new Error('No model name specified.');

  const base = normalizeBase('ollama', baseUrl);
  const url = `${base}/api/pull`;

  let res;
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name, stream: true }),
      signal,
    });
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    throw new Error(`Cannot reach Ollama at ${base}. Make sure Ollama is running.`);
  }

  if (!res.ok || !res.body) {
    let detail = '';
    try { detail = (await res.text()).slice(0, 300); } catch { /* ignore */ }
    throw new Error(`Model pull failed (${res.status}). ${detail}`.trim());
  }

  const decoder = new TextDecoder();
  let buf = '';

  const handleLine = (raw) => {
    const line = raw.trim();
    if (!line) return;
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      return;
    }
    if (obj.error) throw new Error(String(obj.error));
    const status = String(obj.status || '');
    const completed = typeof obj.completed === 'number' && Number.isFinite(obj.completed) ? obj.completed : 0;
    const total = typeof obj.total === 'number' && Number.isFinite(obj.total) ? obj.total : 0;
    const percent = total > 0
      ? Math.min(100, Math.round((completed / total) * 100))
      : (status.toLowerCase() === 'success' ? 100 : 0);
    if (onProgress) onProgress({ status, completed, total, percent });
  };

  try {
    for await (const chunk of res.body) {
      if (signal?.aborted) {
        const abortErr = new Error('Model pull cancelled.');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      buf += decoder.decode(chunk, { stream: true });
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        handleLine(buf.slice(0, nl));
        buf = buf.slice(nl + 1);
      }
    }
    buf += decoder.decode();
    if (buf.trim()) handleLine(buf);
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    throw err;
  }

  return { ok: true, model: name };
}
