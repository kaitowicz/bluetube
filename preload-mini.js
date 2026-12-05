const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('miniPlayer', {
  onState: (callback) => ipcRenderer.on('mini:state', (_event, state) => callback(state)),
  command: (cmd) => ipcRenderer.send('mini:command', cmd),
});
