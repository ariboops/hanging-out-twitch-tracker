const {
  app,
  BrowserWindow,
  Tray,
  Menu,
  nativeImage,
  Notification,
  dialog,
  shell,
  ipcMain,
  nativeTheme,
} = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { configFilePath, createSampleConfig, openConfigFolder } = require('./config-help.cjs');
const {
  DESKTOP_PORT,
  DESKTOP_HOST,
  DESKTOP_ORIGIN,
  DESKTOP_CALLBACK_URL,
  parseHttpUrl,
  resolveDesktopOrigin,
  isUrlForOrigin,
} = require('../shared/desktop-config.cjs');

const TWITCH_HOSTS = new Set(['twitch.tv', 'www.twitch.tv']);
// The app needs notifications and writing the hangout statement to the clipboard.
// Every other browser permission (camera, microphone, location, and so on) stays denied.
const ALLOWED_PERMISSIONS = new Set(['notifications', 'clipboard-sanitized-write']);

function twitchLink(value) {
  const url = parseHttpUrl(value);
  if (!url || url.protocol !== 'https:' || !TWITCH_HOSTS.has(url.hostname.toLowerCase())) return null;
  return url.toString();
}

let mainWindow = null;
let tray = null;
let serverHandle = null;
let isQuitting = false;
let trayHintShown = false;
// "Start with Windows" launches the app with --hidden so it waits in the tray.
const startHidden = process.argv.includes('--hidden');

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
}

// Windows toast notifications need the same app ID as the installer shortcut.
if (gotSingleInstanceLock && process.platform === 'win32' && typeof app.setAppUserModelId === 'function') {
  app.setAppUserModelId(app.isPackaged ? 'com.hangingout.app' : process.execPath);
}

function showWindow() {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

// One push channel keeps the preload snapshot current, including restored tray windows.
function sendSystemTheme() {
  if (!mainWindow || mainWindow.isDestroyed?.()) return;
  mainWindow.webContents?.send?.('desktop:system-theme-changed', Boolean(nativeTheme.shouldUseDarkColors));
}

function showSystemNotification(title, body) {
  if (!Notification.isSupported()) return;
  const notification = new Notification({
    title,
    body,
    icon: path.join(__dirname, 'icon.png'),
  });
  notification.on('click', showWindow);
  notification.show();
}

function showTrayHint() {
  if (trayHintShown) return;
  trayHintShown = true;
  try {
    showSystemNotification(
      'Hanging Out is still running',
      'It is tucked away in your system tray. Click the heart icon to bring it back.',
    );
  } catch {
    // A tray hint is optional.
  }
}

function hideToTray() {
  if (!mainWindow) return;
  mainWindow.hide();
  showTrayHint();
}

function createTray() {
  try {
    const iconPath = path.join(__dirname, 'tray.png');
    let image = nativeImage.createFromPath(iconPath);
    if (image.isEmpty()) image = nativeImage.createFromPath(path.join(__dirname, 'icon.png'));
    const traySize = process.platform === 'darwin' ? 18 : 20;
    image = image.resize({ width: traySize, height: traySize });

    tray = new Tray(image);
    tray.setToolTip('Hanging Out · Twitch watchlist');
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: 'Open Hanging Out', click: showWindow },
        { type: 'separator' },
        {
          label: 'Quit Hanging Out',
          click: () => {
            isQuitting = true;
            app.quit();
          },
        },
      ]),
    );
    tray.on('click', showWindow);
    tray.on('double-click', showWindow);
  } catch (error) {
    // If the desktop has no system tray, keep normal window behavior instead of trapping the window.
    tray = null;
    console.warn('System tray is not available on this desktop:', error.message);
  }
}

async function createWindow() {
  const devUrl = process.env.VITE_DEV_SERVER_URL;
  const allowedOrigin = resolveDesktopOrigin(devUrl);
  const isAppUrl = (value) => isUrlForOrigin(value, allowedOrigin);

  // The shared palette module owns the page and native window background colors.
  const themesModuleUrl = pathToFileURL(path.join(__dirname, '..', 'shared', 'themes.mjs')).href;
  const { SYSTEM_THEME, resolveTheme, themeBackground } = await import(themesModuleUrl);
  const initialBackground = themeBackground(resolveTheme(SYSTEM_THEME, Boolean(nativeTheme.shouldUseDarkColors)));
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 960,
    minHeight: 680,
    show: false,
    title: 'Hanging Out · Twitch watchlist',
    icon: path.join(__dirname, 'icon.png'),
    backgroundColor: initialBackground,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
      navigateOnDragDrop: false,
      devTools: !app.isPackaged,
      additionalArguments: [`--hanging-out-origin=${allowedOrigin}`],
      // Keep the live-status poll and alert chime running while the window is hidden in the tray.
      backgroundThrottling: false,
    },
  });

  // Live updates cover normal use; show and focus re-sync a window that was hidden.
  mainWindow.on('show', sendSystemTheme);
  mainWindow.on('focus', sendSystemTheme);

  mainWindow.setMenuBarVisibility(false);

  // Keep the app window on its own local address. Twitch links open in the normal browser.
  // The one exception is follow import: it signs in on Twitch inside this window and then
  // returns to the local callback. Only Twitch HTTPS pages are allowed during that flow.
  let twitchImportActive = false;
  const isTwitchImportPath = (value, pathname) => {
    if (!isAppUrl(value)) return false;
    try {
      return new URL(value).pathname === pathname;
    } catch {
      return false;
    }
  };
  const isTwitchAuthUrl = (value) => {
    const url = parseHttpUrl(value);
    if (!url || url.protocol !== 'https:') return false;
    const host = url.hostname.toLowerCase();
    return host === 'twitch.tv' || host.endsWith('.twitch.tv');
  };
  const blockForeignNavigation = (event, url) => {
    if (isAppUrl(url)) {
      if (isTwitchImportPath(url, '/api/twitch/import/start')) twitchImportActive = true;
      else if (isTwitchImportPath(url, '/api/twitch/import/callback')) twitchImportActive = false;
      return;
    }
    if (twitchImportActive && isTwitchAuthUrl(url)) return;
    event.preventDefault();
    twitchImportActive = false;
    const twitch = twitchLink(url);
    if (!twitch) return;
    try {
      shell.openExternal(twitch);
    } catch {
      // The link can still be copied by hand.
    }
  };
  mainWindow.webContents.on('will-navigate', blockForeignNavigation);
  mainWindow.webContents.on('will-redirect', blockForeignNavigation);
  mainWindow.webContents.on('did-finish-load', () => {
    if (isAppUrl(mainWindow?.webContents?.getURL?.() || '')) twitchImportActive = false;
  });

  // Allow only the permissions this app uses, and only for its own local origin.
  const appSession = mainWindow.webContents.session;
  if (appSession?.setPermissionRequestHandler) {
    appSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
      const requestUrl = details?.requestingUrl || webContents?.getURL?.() || '';
      callback(ALLOWED_PERMISSIONS.has(permission) && isAppUrl(requestUrl));
    });
  }
  if (appSession?.setPermissionCheckHandler) {
    appSession.setPermissionCheckHandler((webContents, permission, requestingOrigin) => {
      const originUrl = requestingOrigin || webContents?.getURL?.() || '';
      return ALLOWED_PERMISSIONS.has(permission) && isAppUrl(originUrl);
    });
  }

  mainWindow.once('ready-to-show', () => {
    // When started at login, stay in the tray. If there is no tray, still show the window.
    if (startHidden && tray) return;
    mainWindow?.show();
  });

  mainWindow.on('minimize', () => {
    if (!tray) return;
    // Let the native minimize finish before hiding; hiding inside this event can stick the window state.
    setImmediate(() => {
      if (mainWindow && tray && mainWindow.isMinimized()) hideToTray();
    });
  });

  mainWindow.on('close', (event) => {
    if (!isQuitting && tray) {
      event.preventDefault();
      hideToTray();
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  // Twitch links in "Open Twitch" open in the normal browser, not inside the app frame.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    const twitch = twitchLink(url);
    if (twitch) {
      try {
        shell.openExternal(twitch);
      } catch {
        // The link can still be copied by hand.
      }
    }
    return { action: 'deny' };
  });

  const smokeTest = process.env.HANGING_OUT_SMOKE_TEST === '1';
  mainWindow.webContents.once('did-finish-load', () => {
    console.log('Hanging Out desktop window loaded.');
    if (smokeTest) {
      setTimeout(() => {
        isQuitting = true;
        app.quit();
      }, 1200);
    }
  });

  if (devUrl) {
    await mainWindow.loadURL(devUrl);
    return;
  }

  const serverModuleUrl = pathToFileURL(path.join(__dirname, '..', 'server', 'app.mjs')).href;
  const { startServer } = await import(serverModuleUrl);
  // Fixed port and origin keep the Twitch callback URL stable across launches.
  // Do not switch this to port 0 or a random fallback port: Twitch requires an exact redirect URL.
  const userDataDir = app.getPath('userData');
  const envFile = configFilePath(userDataDir);
  serverHandle = await startServer({
    dev: false,
    port: DESKTOP_PORT,
    host: DESKTOP_HOST,
    desktopOrigin: DESKTOP_ORIGIN,
    dataDir: path.join(userDataDir, 'data'),
    // Installed apps keep Twitch keys in a writable per-user file, not inside the app bundle.
    envFile,
  });
  console.log(`Hanging Out desktop server: ${serverHandle.url}`);
  console.log(`Twitch import callback address: ${DESKTOP_CALLBACK_URL}`);
  console.log(`Twitch settings file (optional): ${envFile}`);
  await mainWindow.loadURL(serverHandle.url);
}

if (gotSingleInstanceLock) {
  app.on('second-instance', () => {
    showWindow();
  });

  app.whenReady().then(async () => {
    // Keep Chromium linked to the OS setting; the page decides whether to follow it or use a fixed palette.
    nativeTheme.themeSource = 'system';
    nativeTheme.on('updated', sendSystemTheme);
    // Desktop alerts come from the main process so they still arrive, and clicks restore a tray-hidden window.
    ipcMain.on('desktop:notify', (_event, payload) => {
      if (!payload || typeof payload.title !== 'string' || typeof payload.body !== 'string') return;
      try {
        showSystemNotification(payload.title.slice(0, 160), payload.body.slice(0, 500));
      } catch {
        // The in-app alert still shows if the system rejects a notification.
      }
    });
    ipcMain.on('desktop:set-launch-at-login', (_event, enabled) => {
      try {
        if (typeof app.setLoginItemSettings === 'function') {
          app.setLoginItemSettings({ openAtLogin: Boolean(enabled), args: ['--hidden'] });
        }
      } catch (error) {
        console.warn('Could not change the startup setting:', error.message);
      }
    });
    ipcMain.on('desktop:open-external', (_event, url) => {
      // Only open secure web links from the Settings update button.
      if (typeof url !== 'string' || !/^https:\/\//i.test(url)) return;
      try {
        shell.openExternal(url);
      } catch {
        // The link can still be copied by hand.
      }
    });
    const isMainWindowSender = (event) => Boolean(mainWindow && event?.sender === mainWindow.webContents);
    ipcMain.handle('desktop:open-config-folder', async (event) => {
      if (!isMainWindowSender(event)) return { ok: false, error: 'Not allowed.' };
      return openConfigFolder(app.getPath('userData'), shell);
    });
    ipcMain.handle('desktop:create-sample-config', (event) => {
      if (!isMainWindowSender(event)) return { ok: false, error: 'Not allowed.' };
      return createSampleConfig(app.getPath('userData'));
    });
    // Preload reads one synchronous snapshot at page load, then follows pushed updates.
    ipcMain.on('desktop:get-system-theme', (event) => {
      event.returnValue = Boolean(nativeTheme.shouldUseDarkColors);
    });
    ipcMain.on('desktop:set-window-background', (event, color) => {
      if (typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color)) return;
      if (!mainWindow || event?.sender !== mainWindow.webContents) return;
      if (typeof mainWindow.setBackgroundColor !== 'function') return;
      try {
        mainWindow.setBackgroundColor(color);
      } catch {
        // The page still draws its own theme if the native background cannot change.
      }
    });
    createTray();
    try {
      await createWindow();
    } catch (error) {
      console.error('Could not start Hanging Out:', error);
      const portInUse = error?.code === 'EADDRINUSE';
      const detail = portInUse
        ? `Hanging Out needs local port ${DESKTOP_PORT} for its Twitch sign-in callback, but another program is already using that port.\n\nClose that program, then start Hanging Out again.`
        : error.message || String(error);
      const sourceHint = portInUse ? '' : '\n\nIf you are running from source, run "npm run build" first.';
      dialog.showErrorBox('Hanging Out could not start', `${detail}${sourceHint}`);
      isQuitting = true;
      app.quit();
    }
  });

  app.on('activate', () => {
    showWindow();
  });

  app.on('window-all-closed', () => {
    // The tray keeps the app alive. If no tray exists, close normally.
    if (!tray) app.quit();
  });

  app.on('before-quit', () => {
    isQuitting = true;
  });

  app.on('will-quit', () => {
    if (serverHandle) {
      serverHandle.close().catch(() => {});
      serverHandle = null;
    }
  });
}
