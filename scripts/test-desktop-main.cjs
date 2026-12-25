// Wiring test for electron/main.cjs without opening a GUI window.
// A fake "electron" module lets the real main process code start its embedded
// server, load the fixed localhost URL, and show the busy-port error dialog.
//
// Run: npm run test:desktop
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

const {
  DESKTOP_PORT,
  DESKTOP_ORIGIN,
  DESKTOP_CALLBACK_URL,
} = require('../shared/desktop-config.cjs');

const mainPath = path.resolve(__dirname, '..', 'electron', 'main.cjs');
const preloadPath = path.resolve(__dirname, '..', 'electron', 'preload.cjs');
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ho-desktop-main-test-'));

process.env.TWITCH_CLIENT_ID = 'desktop-main-test-client';
process.env.TWITCH_CLIENT_SECRET = 'desktop-main-test-secret';
process.env.PUBLIC_URL = 'https://web.example.test';
process.env.HANGING_OUT_DISABLE_EVENTSUB = '1';
delete process.env.HANGING_OUT_SMOKE_TEST;
delete process.env.VITE_DEV_SERVER_URL;

let passed = 0;
const failures = [];
function check(name, condition, detail = '') {
  if (condition) {
    passed += 1;
    console.log(`PASS ${name}`);
  } else {
    failures.push(name);
    console.log(`FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function makeFakeElectron() {
  const state = {
    loadedUrls: [],
    dialogs: [],
    quitCalls: 0,
    handlers: {},
    tray: null,
    trayTooltip: '',
    trayMenu: null,
    trayHandlers: {},
    trayNotifications: [],
    notificationInstances: [],
    windowOptions: null,
    window: null,
    windowHandlers: {},
    exposed: {},
    sentIpc: [],
    ipcHandlers: {},
    hideCalls: 0,
    showCalls: 0,
    focusCalls: 0,
    restoreCalls: 0,
    closePrevented: false,
    aumid: null,
    loginItems: [],
    openedExternal: [],
  };
  let readyResolve;
  const readyPromise = new Promise((resolve) => {
    readyResolve = resolve;
  });

  class FakeBrowserWindow {
    constructor(options) {
      state.windowOptions = options;
      state.window = this;
      this._visible = false;
      this._minimized = false;
      this.webContents = {
        once: (event, callback) => {
          if (event === 'did-finish-load') this._didFinishLoad = callback;
        },
        setWindowOpenHandler: () => {},
      };
    }
    setMenuBarVisibility() {}
    once(event, callback) {
      if (event === 'ready-to-show') this._readyToShow = callback;
    }
    on(event, callback) {
      (state.windowHandlers[event] ||= []).push(callback);
    }
    show() {
      this._visible = true;
      state.showCalls += 1;
    }
    hide() {
      this._visible = false;
      state.hideCalls += 1;
    }
    focus() {
      state.focusCalls += 1;
    }
    restore() {
      this._minimized = false;
      state.restoreCalls += 1;
    }
    isMinimized() {
      return this._minimized;
    }
    isVisible() {
      return this._visible;
    }
    loadURL(url) {
      state.loadedUrls.push(url);
      this._didFinishLoad?.();
      return Promise.resolve();
    }
  }

  class FakeTray {
    constructor() {
      state.tray = this;
    }
    setToolTip(tooltip) {
      state.trayTooltip = tooltip;
    }
    setContextMenu(menu) {
      state.trayMenu = menu;
    }
    on(event, callback) {
      (state.trayHandlers[event] ||= []).push(callback);
    }
  }

  class FakeNotification {
    static isSupported() {
      return true;
    }
    constructor(options) {
      this.options = options;
      state.notificationInstances.push(this);
    }
    on(event, callback) {
      if (event === 'click') this.onClick = callback;
    }
    show() {
      state.trayNotifications.push(this.options);
    }
  }

  const fakeElectron = {
    app: {
      requestSingleInstanceLock: () => true,
      whenReady: () => readyPromise,
      on: (event, callback) => {
        (state.handlers[event] ||= []).push(callback);
      },
      quit: () => {
        state.quitCalls += 1;
      },
      getPath: () => path.join(tempRoot, 'userData'),
      isReady: () => true,
      isPackaged: true,
      setAppUserModelId: (id) => {
        state.aumid = id;
      },
      setLoginItemSettings: (settings) => {
        state.loginItems.push(settings);
      },
    },
    ipcMain: {
      on: (event, callback) => {
        (state.ipcHandlers[event] ||= []).push(callback);
      },
    },
    contextBridge: {
      exposeInMainWorld: (name, api) => {
        state.exposed[name] = api;
      },
    },
    ipcRenderer: {
      send: (channel, ...args) => {
        state.sentIpc.push([channel, ...args]);
      },
    },
    BrowserWindow: FakeBrowserWindow,
    Tray: FakeTray,
    Menu: { buildFromTemplate: (template) => template },
    nativeImage: {
      createFromPath: () => ({
        isEmpty: () => false,
        resize: () => ({ isEmpty: () => false }),
      }),
    },
    Notification: FakeNotification,
    dialog: {
      showErrorBox: (title, detail) => {
        state.dialogs.push({ title, detail });
      },
    },
    shell: {
      openExternal: (url) => {
        state.openedExternal.push(url);
      },
    },
  };

  return { fakeElectron, state, resolveReady: () => readyResolve() };
}

async function run() {
  const originalLoad = Module._load;
  let currentFake = null;

  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === 'electron' && parent && [mainPath, preloadPath].includes(path.resolve(parent.filename))) {
      return currentFake;
    }
    return originalLoad.apply(this, arguments);
  };

  try {
    // ---------- Start with Windows: launch with --hidden and wait in the tray ----------
    const hidden = makeFakeElectron();
    currentFake = hidden.fakeElectron;
    process.argv.push('--hidden');
    require(mainPath);
    hidden.resolveReady();
    const hiddenDeadline = Date.now() + 8000;
    while (hidden.state.loadedUrls.length === 0 && hidden.state.dialogs.length === 0 && Date.now() < hiddenDeadline) {
      await wait(30);
    }
    check(
      'a hidden launch starts the app and its tray quietly',
      hidden.state.loadedUrls[0] === DESKTOP_ORIGIN && Boolean(hidden.state.tray) && hidden.state.dialogs.length === 0,
      JSON.stringify({ urls: hidden.state.loadedUrls, dialogs: hidden.state.dialogs }),
    );
    hidden.state.window._readyToShow?.();
    check('a hidden launch stays out of the way on ready-to-show', hidden.state.showCalls === 0 && hidden.state.window.isVisible() === false);
    for (const handler of hidden.state.trayHandlers.click || []) handler();
    check('clicking the tray icon shows a hidden launch', hidden.state.showCalls === 1 && hidden.state.window.isVisible() === true);
    for (const handler of hidden.state.handlers['before-quit'] || []) handler({});
    for (const handler of hidden.state.handlers['will-quit'] || []) handler({});
    await wait(350);
    process.argv.pop();
    delete require.cache[require.resolve(mainPath)];
    delete require.cache[require.resolve(preloadPath)];

    // ---------- Normal desktop start ----------
    const first = makeFakeElectron();
    currentFake = first.fakeElectron;
    require(mainPath);
    first.resolveReady();

    const startDeadline = Date.now() + 8000;
    while (first.state.loadedUrls.length === 0 && first.state.dialogs.length === 0 && Date.now() < startDeadline) {
      await wait(30);
    }

    check('desktop main starts without an error dialog', first.state.dialogs.length === 0, JSON.stringify(first.state.dialogs));
    check('desktop main loads the browser window on the fixed localhost origin', first.state.loadedUrls[0] === DESKTOP_ORIGIN, JSON.stringify(first.state.loadedUrls));
    check('system tray is created', Boolean(first.state.tray));
    check(
      'desktop window keeps timers running while hidden in the tray',
      first.state.windowOptions?.webPreferences?.backgroundThrottling === false,
      JSON.stringify(first.state.windowOptions?.webPreferences),
    );

    require(preloadPath);
    const desktopApi = first.state.exposed.desktop;
    check(
      'preload exposes desktop alert notifications',
      desktopApi?.isDesktop === true && typeof desktopApi?.notify === 'function',
      JSON.stringify(Object.keys(desktopApi || {})),
    );
    desktopApi?.notify({ title: 'Luna Rae is live on Twitch', body: 'Minecraft' });
    check(
      'preload forwards desktop alerts to the main process',
      first.state.sentIpc.some(
        ([channel, payload]) =>
          channel === 'desktop:notify' && payload?.title === 'Luna Rae is live on Twitch' && payload?.body === 'Minecraft',
      ),
      JSON.stringify(first.state.sentIpc),
    );
    check(
      'preload exposes startup and update link helpers',
      typeof desktopApi?.setLaunchAtLogin === 'function' && typeof desktopApi?.openExternal === 'function',
      JSON.stringify(Object.keys(desktopApi || {})),
    );
    desktopApi?.setLaunchAtLogin(true);
    desktopApi?.openExternal('https://example.test/releases');
    check(
      'preload forwards startup and update link requests to the main process',
      first.state.sentIpc.some(([channel, value]) => channel === 'desktop:set-launch-at-login' && value === true) &&
        first.state.sentIpc.some(
          ([channel, value]) => channel === 'desktop:open-external' && value === 'https://example.test/releases',
        ),
      JSON.stringify(first.state.sentIpc),
    );

    if (first.state.loadedUrls.length > 0) {
      let response = await fetch(`${DESKTOP_ORIGIN}/api/meta?origin=${encodeURIComponent('https://attacker.example')}`);
      const meta = await response.json();
      check('running desktop main serves desktop metadata on the fixed port', response.status === 200 && meta.desktop === true, JSON.stringify(meta));
      check(
        'running desktop main reports the exact callback address',
        meta.callbackUrl === DESKTOP_CALLBACK_URL && meta.callbackUrl === 'http://localhost:43117/api/twitch/import/callback',
        meta.callbackUrl,
      );
      const expectedConfigFile = path.join(tempRoot, 'userData', 'config.env');
      check(
        'desktop main reads optional Twitch keys from the user data config.env',
        meta.configFile === expectedConfigFile,
        String(meta.configFile),
      );

      response = await fetch(`${DESKTOP_ORIGIN}/`, { redirect: 'manual' });
      check('running desktop main serves the built app at the fixed origin', response.status === 200 && (await response.text()).includes('Hanging Out'));

      response = await fetch(`${DESKTOP_ORIGIN}/api/twitch/import/callback?code=bad&state=missing`, { redirect: 'manual' });
      const callbackRedirect = response.headers.get('location') || '';
      const callbackUrl = new URL(callbackRedirect || 'https://invalid.test');
      check(
        'twitch callback route answers on the fixed localhost address',
        response.status === 302 &&
          callbackUrl.origin === DESKTOP_ORIGIN &&
          callbackUrl.searchParams.get('import') === 'error' &&
          /expired or was already used/.test(callbackUrl.searchParams.get('message') || ''),
        callbackRedirect,
      );
    }

    // ---------- Tray minimize, close, and notification clicks ----------
    first.state.window._minimized = true;
    for (const handler of first.state.windowHandlers.minimize || []) handler();
    await wait(25);
    check(
      'minimizing hides the window in the tray and shows a one-time hint',
      first.state.hideCalls === 1 &&
        first.state.trayNotifications.length === 1 &&
        first.state.trayNotifications[0].title === 'Hanging Out is still running',
      JSON.stringify(first.state.trayNotifications),
    );
    for (const handler of first.state.trayHandlers.click || []) handler();
    check(
      'clicking the tray icon restores and shows the window',
      first.state.restoreCalls === 1 &&
        first.state.showCalls === 1 &&
        first.state.focusCalls === 1 &&
        first.state.window.isMinimized() === false,
    );

    const closeEvent = {
      preventDefault: () => {
        first.state.closePrevented = true;
      },
    };
    for (const handler of first.state.windowHandlers.close || []) handler(closeEvent);
    check(
      'closing the window hides it in the tray instead of quitting',
      first.state.closePrevented === true && first.state.hideCalls === 2,
    );
    check('the tray hint is not repeated on later hides', first.state.trayNotifications.length === 1);

    for (const handler of first.state.ipcHandlers['desktop:notify'] || []) {
      handler({}, { title: 'Luna Rae is live on Twitch', body: 'Minecraft' });
      handler({}, { title: 123, body: 'ignored' });
    }
    const alertNotification = first.state.notificationInstances[1];
    check(
      'desktop alerts are shown by the main process',
      first.state.trayNotifications.length === 2 &&
        alertNotification?.options.title === 'Luna Rae is live on Twitch' &&
        alertNotification?.options.body === 'Minecraft',
      JSON.stringify(first.state.trayNotifications),
    );
    alertNotification?.onClick?.();
    check(
      'clicking a live alert restores the window from the tray',
      first.state.showCalls === 2 && first.state.focusCalls === 2,
    );

    for (const handler of first.state.ipcHandlers['desktop:set-launch-at-login'] || []) {
      handler({}, true);
      handler({}, false);
    }
    check(
      'startup IPC sets the login item with the hidden flag',
      first.state.loginItems.length === 2 &&
        first.state.loginItems[0].openAtLogin === true &&
        first.state.loginItems[0].args?.includes('--hidden') &&
        first.state.loginItems[1].openAtLogin === false,
      JSON.stringify(first.state.loginItems),
    );
    for (const handler of first.state.ipcHandlers['desktop:open-external'] || []) {
      handler({}, 'https://example.test/releases');
      handler({}, 'http://insecure.test/');
      handler({}, 'javascript:alert(1)');
      handler({}, 42);
    }
    check(
      'update links open only secure https addresses',
      JSON.stringify(first.state.openedExternal) === JSON.stringify(['https://example.test/releases']),
      JSON.stringify(first.state.openedExternal),
    );

    const trayOpen = first.state.trayMenu?.find((item) => item.label === 'Open Hanging Out');
    const trayQuit = first.state.trayMenu?.find((item) => item.label === 'Quit Hanging Out');
    check(
      'tray menu has Open and Quit actions',
      Boolean(trayOpen && trayQuit) && typeof trayOpen.click === 'function' && typeof trayQuit.click === 'function',
    );
    trayOpen?.click();
    check('tray Open shows the window', first.state.showCalls === 3 && first.state.focusCalls === 3);

    // ---------- Port already busy ----------
    // The first fake main still holds port 43117. A second desktop start must
    // explain the port problem instead of silently using a random port.
    const second = makeFakeElectron();
    currentFake = second.fakeElectron;
    delete require.cache[require.resolve(mainPath)];
    require(mainPath);
    second.resolveReady();

    const conflictDeadline = Date.now() + 5000;
    while (second.state.dialogs.length === 0 && second.state.loadedUrls.length === 0 && Date.now() < conflictDeadline) {
      await wait(30);
    }

    const dialog = second.state.dialogs[0];
    check('a busy desktop port shows an error dialog', Boolean(dialog) && dialog.title === 'Hanging Out could not start', JSON.stringify(second.state.dialogs));
    check(
      'the busy-port dialog names the fixed port and tells the user what to do',
      Boolean(dialog) && dialog.detail.includes(String(DESKTOP_PORT)) && /another program/i.test(dialog.detail) && /Close that program/i.test(dialog.detail),
      dialog?.detail || '',
    );
    check('a failed desktop start never loads a random-port window', second.state.loadedUrls.length === 0 && second.state.quitCalls >= 1);

    trayQuit?.click();
    check('tray Quit exits the app', first.state.quitCalls >= 1);

    // Ask the first instance to close its embedded server.
    for (const handler of first.state.handlers['before-quit'] || []) handler({ preventDefault() {} });
    for (const handler of first.state.handlers['will-quit'] || []) handler({ preventDefault() {} });
    await wait(250);
  } catch (error) {
    failures.push(`unexpected error: ${error.stack || error.message}`);
    console.error('Unexpected test error:', error);
  } finally {
    Module._load = originalLoad;
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }

  console.log(failures.length === 0 ? `\nAll ${passed} desktop main checks passed.` : `\n${failures.length} check(s) failed, ${passed} passed.`);
  process.exit(failures.length === 0 ? 0 : 1);
}

run();
