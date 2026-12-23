const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('desk', {
  lookup: (q) => ipcRenderer.invoke('lookup', q),
  rankings: (query) => ipcRenderer.invoke('market:rankings', query),
  marketKey: (data) => ipcRenderer.invoke('market:key', data),
  marketConnect: (data) => ipcRenderer.invoke('market:connect', data),
  detail: (data) => ipcRenderer.invoke('market:detail', data),
  candles: (data) => ipcRenderer.invoke('market:candles', data),
  submitPaper: (data) => ipcRenderer.invoke('paper:submit', data),
  cancelPaper: (data) => ipcRenderer.invoke('paper:cancel', data),
  paperSnapshot: () => ipcRenderer.invoke('paper:snapshot'),
  action: (type, data) => ipcRenderer.invoke('action', type, data),
  subscribe: (callback) => ipcRenderer.on('state', (_, value) => callback(value)),
});
