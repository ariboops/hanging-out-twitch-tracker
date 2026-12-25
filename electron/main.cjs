const { app, BrowserWindow, Tray, Menu, nativeImage, Notification, dialog, shell, ipcMain } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const {
  DESKTOP_PORT,
  DESKTOP_HOST,
  DESKTOP_ORIGIN,
  DESKTOP_CALLBACK_URL,
} = require('../shared/desktop-config.cjs');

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
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1000,
    minHeight: 680,
    show: false,
    title: 'Hanging Out · Twitch watchlist',
    icon: path.join(__dirname, 'icon.png'),
    backgroundColor: '#f7f2ed',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // Keep the live-status poll and alert chime running while the window is hidden in the tray.
      backgroundThrottling: false,
    },
  });

  mainWindow.setMenuBarVisibility(false);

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
    if (/^https:\/\/(www\.)?twitch\.tv\//i.test(url)) {
      shell.openExternal(url);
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

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    await mainWindow.loadURL(devUrl);
    return;
  }

  const serverModuleUrl = pathToFileURL(path.join(__dirname, '..', 'server', 'app.mjs')).href;
  const { startServer } = await import(serverModuleUrl);
  // Fixed port and origin keep the Twitch callback URL stable across launches.
  // Do not switch this to port 0 or a random fallback port: Twitch requires an exact redirect URL.
  const userDataDir = app.getPath('userData');
  const envFile = path.join(userDataDir, 'config.env');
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
