'use strict';

// Preload for the shell window (index.html). Exposes a narrow, typed API.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('warren', {
  info: () => ipcRenderer.invoke('app:info'),
  loadState: () => ipcRenderer.invoke('canvas:load-state'),
  saveState: (json) => ipcRenderer.invoke('canvas:save-state', json),
  exportCanvas: (json, name) => ipcRenderer.invoke('canvas:export', json, name),
  openExternal: (url) => ipcRenderer.invoke('shell:open-external', url),
  onGuestOpenLink: (cb) => {
    const handler = (_event, payload) => cb(payload);
    ipcRenderer.on('canvas:guest-open-link', handler);
    return () => ipcRenderer.removeListener('canvas:guest-open-link', handler);
  },
});
