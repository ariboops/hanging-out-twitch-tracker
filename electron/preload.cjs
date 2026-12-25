const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  isDesktop: true,
  notify: (payload) => {
    if (!payload || typeof payload.title !== 'string' || typeof payload.body !== 'string') return;
    ipcRenderer.send('desktop:notify', {
      title: payload.title.slice(0, 160),
      body: payload.body.slice(0, 500),
    });
  },
  setLaunchAtLogin: (enabled) => {
    ipcRenderer.send('desktop:set-launch-at-login', Boolean(enabled));
  },
  openExternal: (url) => {
    if (typeof url !== 'string') return;
    ipcRenderer.send('desktop:open-external', url.slice(0, 2000));
  },
});
