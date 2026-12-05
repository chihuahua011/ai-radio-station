const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('radio', {
  info: () => ipcRenderer.invoke('info'),
  chooseFolder: () => ipcRenderer.invoke('chooseFolder'),
  editShow: () => ipcRenderer.invoke('editShow'),
  connectSpotify: () => ipcRenderer.invoke('connectSpotify'),
  start: () => ipcRenderer.invoke('start'),
  getConfig: () => ipcRenderer.invoke('getConfig'),
  saveConfig: config => ipcRenderer.invoke('saveConfig', config),
  command: (name, id) => ipcRenderer.send('command', { name, id }),
  onMessage: handler => {
    const listener = (_event, message) => handler(message)
    ipcRenderer.on('station', listener)
    return () => ipcRenderer.removeListener('station', listener)
  },
})
