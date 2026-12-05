const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('radio', {
  info: () => ipcRenderer.invoke('info'),
  chooseFolder: () => ipcRenderer.invoke('chooseFolder'),
  editShow: () => ipcRenderer.invoke('editShow'),
  connectSpotify: () => ipcRenderer.invoke('connectSpotify'),
  start: () => ipcRenderer.invoke('start'),
  command: (name, id) => ipcRenderer.send('command', { name, id }),
  onMessage: handler => ipcRenderer.on('station', (_event, message) => handler(message)),
})
