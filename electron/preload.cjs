const { contextBridge, ipcRenderer } = require('electron');

// The main process passes the trusted origin through additionalArguments.
const ORIGIN_FLAG = '--hanging-out-origin=';
const TRUSTED_ORIGIN = (() => {
  const flag = Array.isArray(process.argv)
    ? process.argv.find((value) => typeof value === 'string' && value.startsWith(ORIGIN_FLAG))
    : '';
  if (!flag) return '';
  try {
    return new URL(flag.slice(ORIGIN_FLAG.length)).origin;
  } catch {
    return '';
  }
})();

// Only the local app page needs the desktop helpers. Twitch sign-in pages load
// in the same window during follow import, but they must not see this bridge.
function isLocalAppPage() {
  try {
    return Boolean(TRUSTED_ORIGIN) && window.location.origin === TRUSTED_ORIGIN;
  } catch {
    return false;
  }
}

if (isLocalAppPage()) {
  // One synchronous snapshot is ready before the first paint; the main process pushes later changes.
  let currentSystemTheme = (() => {
    try {
      const value = ipcRenderer.sendSync('desktop:get-system-theme');
      return typeof value === 'boolean' ? value : null;
    } catch {
      return null;
    }
  })();
  const systemThemeListeners = new Set();
  ipcRenderer.on('desktop:system-theme-changed', (_event, isDark) => {
    if (typeof isDark !== 'boolean' || isDark === currentSystemTheme) return;
    currentSystemTheme = isDark;
    for (const listener of [...systemThemeListeners]) {
      try {
        listener(isDark);
      } catch {
        // One renderer listener should not stop the others.
      }
    }
  });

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
    openConfigFolder: () => ipcRenderer.invoke('desktop:open-config-folder'),
    createSampleConfig: () => ipcRenderer.invoke('desktop:create-sample-config'),
    getSystemTheme: () => currentSystemTheme,
    onSystemThemeChange: (callback) => {
      if (typeof callback !== 'function') return () => {};
      systemThemeListeners.add(callback);
      return () => systemThemeListeners.delete(callback);
    },
    setWindowBackground: (color) => {
      if (typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color)) return;
      ipcRenderer.send('desktop:set-window-background', color);
    },
  });
}
