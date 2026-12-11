const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('stannum', {
  onPickMode: (cb) => ipcRenderer.on('pick-mode', (_e, data) => cb(data)),
  onClear: (cb) => ipcRenderer.on('clear', () => cb()),
  onToast: (cb) => ipcRenderer.on('toast', (_e, msg) => cb(msg)),
  onStream: (cb) => ipcRenderer.on('stream', (_e, ev) => cb(ev)),
  setIgnore: (ignore) => ipcRenderer.send('set-ignore', ignore),
  ask: (req) => ipcRenderer.invoke('ask', req),
  followUp: (req) => ipcRenderer.invoke('follow-up', req),
  copy: (text) => ipcRenderer.send('copy', text),
  setRegion: (r) => ipcRenderer.invoke('set-region', r),
  pickFiles: () => ipcRenderer.invoke('pick-files'),
  pathForFile: (file) => { try { return webUtils.getPathForFile(file); } catch { return ''; } },
  voiceTyping: () => ipcRenderer.send('voice-typing'),
  openSettings: () => ipcRenderer.send('open-settings'),
  quit: () => ipcRenderer.send('quit'),
  getConfig: () => ipcRenderer.invoke('get-config'),
  saveConfig: (c) => ipcRenderer.invoke('save-config', c),
});
