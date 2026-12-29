const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('setup', {
  status: () => ipcRenderer.invoke('setup-status'),
  setLanguage: (lang) => ipcRenderer.invoke('set-language', lang),
  install: (id) => ipcRenderer.invoke('setup-install', id),
  onLine: (cb) => ipcRenderer.on('setup-line', (_e, line) => cb(line)),
  login: (id) => ipcRenderer.invoke('setup-login', id),
  check: (id) => ipcRenderer.invoke('setup-check', id),
  saveKey: (id, key) => ipcRenderer.invoke('setup-key', { id, key }),
  finish: (id, mode) => ipcRenderer.invoke('setup-finish', { id, mode }),
  openExternal: (url) => ipcRenderer.send('open-external', url),
  close: () => ipcRenderer.send('setup-close'),
});
