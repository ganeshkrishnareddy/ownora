// Bridge between the page and the Electron main process.

const { contextBridge, ipcRenderer } = require('electron');

// Electron adds a long prefix to errors from the main process. Remove it so the
// page shows only the real message.
async function invoke(channel, ...args) {
  try {
    return await ipcRenderer.invoke(channel, ...args);
  } catch (err) {
    const raw = String((err && err.message) || err);
    const clean = raw.replace(/^Error invoking remote method '[^']*':\s*(?:Error:\s*)?/, '');
    throw new Error(clean);
  }
}

contextBridge.exposeInMainWorld('ownora', {
  getState: () => invoke('state:get'),
  saveSettings: (partial) => invoke('settings:save', partial),
  getContentProtection: () => invoke('window:getContentProtection'),
  setContentProtection: (enabled) => invoke('window:setContentProtection', enabled),
  getWindowStatus: () => invoke('window:getStatus'),
  setHideFromTaskbar: (hide) => invoke('window:setHideFromTaskbar', hide),
  setClickThrough: (enabled) => invoke('window:setClickThrough', enabled),
  setMiniHud: (enabled) => invoke('window:setMiniHud', enabled),
  snapWindow: (corner) => invoke('window:snap', corner),
  setOpacity: (value) => invoke('window:setOpacity', value),
  hideToTray: () => invoke('window:hide'),
  showWindow: () => invoke('window:show'),
  quitApp: () => invoke('window:quit'),
  openExternal: (url) => invoke('app:openExternal', url),
  onWindowStatus: (cb) => ipcRenderer.on('window:status', (_e, s) => cb(s)),
  saveProfile: (profile) => invoke('profile:save', profile),
  listModels: (partial) => invoke('models:list', partial),
  detectSetup: () => invoke('setup:detect'),
  installOllama: () => invoke('setup:installOllama'),
  installWhisper: () => invoke('setup:installWhisper'),
  pullModel: (payload) => invoke('setup:pullModel', payload),
  abortPull: () => invoke('setup:abortPull'),
  onSetupProgress: (cb) => ipcRenderer.on('setup:progress', (_e, d) => cb(d)),
  onWhisperProgress: (cb) => ipcRenderer.on('setup:whisperProgress', (_e, d) => cb(d)),
  getFillers: (payload) => invoke('coach:fillers', payload),
  importResumeFile: () => invoke('resume:importFile'),
  captureRegion: () => invoke('vision:captureRegion'),
  startVision: (payload) => invoke('vision:start', payload),
  abortVision: (id) => invoke('vision:abort', id),
  onVisionChunk: (cb) => ipcRenderer.on('vision:chunk', (_e, d) => cb(d)),
  onVisionDone: (cb) => ipcRenderer.on('vision:done', (_e, d) => cb(d)),
  onVisionError: (cb) => ipcRenderer.on('vision:error', (_e, d) => cb(d)),
  onCaptureCodeHotkey: (cb) => ipcRenderer.on('hotkey:captureCode', () => cb()),
  startChat: (payload) => invoke('chat:start', payload),
  abortChat: (id) => invoke('chat:abort', id),
  onChunk: (cb) => ipcRenderer.on('chat:chunk', (_e, d) => cb(d)),
  onDone: (cb) => ipcRenderer.on('chat:done', (_e, d) => cb(d)),
  onError: (cb) => ipcRenderer.on('chat:error', (_e, d) => cb(d)),
  onHotkey: (cb) => ipcRenderer.on('hotkey:answer', () => cb()),
  analyzeAts: (payload) => invoke('ats:analyze', payload),
  matchCareerPage: (payload) => invoke('career:match', payload),
  transcribe: (payload) => invoke('stt:transcribe', payload),
  listSessions: () => invoke('sessions:list'),
  saveSession: (session) => invoke('sessions:save', session),
  deleteSession: (id) => invoke('sessions:delete', id),
  exportSessions: (payload) => invoke('sessions:export', payload),
});
