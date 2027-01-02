// Wiring test for electron/main.cjs without opening a GUI window.
// A fake "electron" module lets the real main process code start its embedded
// server, load the fixed localhost URL, and show the busy-port error dialog.
//
// Run: npm run test:desktop
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { pathToFileURL } = require('node:url');

const mainPath = path.resolve(__dirname, '..', 'electron', 'main.cjs');
const preloadPath = path.resolve(__dirname, '..', 'electron', 'preload.cjs');
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ho-desktop-main-test-'));
const expectedConfigFile = path.join(tempRoot, 'userData', 'config.env');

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
    sentSync: [],
    invokedIpc: [],
    ipcHandlers: {},
    handledIpc: {},
    openedPaths: [],
    openPathError: '',
    sentToWindow: [],
    windowBackgrounds: [],
    nativeTheme: { themeSource: 'unset', shouldUseDarkColors: false, handlers: {} },
    ipcRendererHandlers: {},
    hideCalls: 0,
    showCalls: 0,
    focusCalls: 0,
    restoreCalls: 0,
    closePrevented: false,
    aumid: null,
    loginItems: [],
    openedExternal: [],
    webContentsHandlers: {},
    windowOpenHandler: null,
    permissionRequestHandler: null,
    permissionCheckHandler: null,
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
        on: (event, callback) => {
          (state.webContentsHandlers[event] ||= []).push(callback);
        },
        setWindowOpenHandler: (handler) => {
          state.windowOpenHandler = handler;
        },
        getURL: () => state.loadedUrls[state.loadedUrls.length - 1] || '',
        send: (channel, ...args) => {
          state.sentToWindow.push([channel, ...args]);
        },
        session: {
          setPermissionRequestHandler: (handler) => {
            state.permissionRequestHandler = handler;
          },
          setPermissionCheckHandler: (handler) => {
            state.permissionCheckHandler = handler;
          },
        },
      };
    }
    setMenuBarVisibility() {}
    setBackgroundColor(color) {
      this._backgroundColor = color;
      state.windowBackgrounds.push(color);
    }
    isDestroyed() {
      return false;
    }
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
      handle: (event, callback) => {
        state.handledIpc[event] = callback;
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
      on: (channel, handler) => {
        (state.ipcRendererHandlers[channel] ||= []).push(handler);
      },
      sendSync: (channel, ...args) => {
        state.sentSync.push([channel, ...args]);
        const event = { sender: state.window?.webContents, returnValue: undefined };
        for (const handler of state.ipcHandlers[channel] || []) handler(event, ...args);
        return event.returnValue;
      },
      invoke: async (channel, ...args) => {
        state.invokedIpc.push([channel, ...args]);
        const handler = state.handledIpc[channel];
        if (!handler) throw new Error(`No IPC handler for ${channel}`);
        return handler({ sender: state.window?.webContents }, ...args);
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
      openPath: async (target) => {
        state.openedPaths.push(target);
        return state.openPathError;
      },
    },
    nativeTheme: {
      get themeSource() {
        return state.nativeTheme.themeSource;
      },
      set themeSource(value) {
        state.nativeTheme.themeSource = value;
      },
      get shouldUseDarkColors() {
        return state.nativeTheme.shouldUseDarkColors;
      },
      on: (event, callback) => {
        (state.nativeTheme.handlers[event] ||= []).push(callback);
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
    const { findFreeTestPort } = await import(
      pathToFileURL(path.resolve(__dirname, 'test-port.mjs')).href
    );
    const defaultDesktopConfig = require('../shared/desktop-config.cjs');
    const isolatedDesktopPort = await findFreeTestPort();
    process.env.HANGING_OUT_TEST_DESKTOP_PORT = String(isolatedDesktopPort);
    delete require.cache[require.resolve('../shared/desktop-config.cjs')];
    const {
      DESKTOP_PORT,
      DESKTOP_ORIGIN,
      DESKTOP_CALLBACK_URL,
      resolveDesktopOrigin,
      isUrlForOrigin,
    } = require('../shared/desktop-config.cjs');
    check(
      'the production desktop config keeps the documented fixed address',
      defaultDesktopConfig.DEFAULT_DESKTOP_PORT === 43117 &&
        defaultDesktopConfig.DESKTOP_PORT === 43117 &&
        defaultDesktopConfig.DESKTOP_ORIGIN === 'http://localhost:43117' &&
        defaultDesktopConfig.DESKTOP_CALLBACK_URL === 'http://localhost:43117/api/twitch/import/callback' &&
        defaultDesktopConfig.resolveDesktopOrigin('') === 'http://localhost:43117',
      JSON.stringify({
        port: defaultDesktopConfig.DESKTOP_PORT,
        origin: defaultDesktopConfig.DESKTOP_ORIGIN,
        callback: defaultDesktopConfig.DESKTOP_CALLBACK_URL,
      }),
    );
    check(
      'desktop tests use an isolated loopback port',
      DESKTOP_PORT === isolatedDesktopPort && DESKTOP_PORT !== defaultDesktopConfig.DESKTOP_PORT,
      JSON.stringify({ isolatedDesktopPort, activePort: DESKTOP_PORT }),
    );

    const { SYSTEM_DARK_THEME, SYSTEM_LIGHT_THEME, themeBackground } = await import(
      pathToFileURL(path.resolve(__dirname, '..', 'shared', 'themes.mjs')).href
    );
    const darkWindowBackground = themeBackground(SYSTEM_DARK_THEME);
    const lightWindowBackground = themeBackground(SYSTEM_LIGHT_THEME);

    // ---------- Start with Windows: launch with --hidden and wait in the tray ----------
    const hidden = makeFakeElectron();
    hidden.state.nativeTheme.shouldUseDarkColors = true;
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
    check(
      'a dark system setting starts the window with the dark background and keeps the native theme on system',
      hidden.state.windowOptions?.backgroundColor === darkWindowBackground && hidden.state.nativeTheme.themeSource === 'system',
      JSON.stringify({ backgroundColor: hidden.state.windowOptions?.backgroundColor, themeSource: hidden.state.nativeTheme.themeSource }),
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
    check(
      'a light system setting starts the window with the light background',
      first.state.windowOptions?.backgroundColor === lightWindowBackground && first.state.nativeTheme.themeSource === 'system',
      JSON.stringify({ backgroundColor: first.state.windowOptions?.backgroundColor, themeSource: first.state.nativeTheme.themeSource }),
    );
    check('system tray is created', Boolean(first.state.tray));
    check(
      'desktop window keeps timers running while hidden in the tray',
      first.state.windowOptions?.webPreferences?.backgroundThrottling === false,
      JSON.stringify(first.state.windowOptions?.webPreferences),
    );
    check(
      'packaged desktop windows disable developer tools and embedded web views',
      first.state.windowOptions?.webPreferences?.devTools === false &&
        first.state.windowOptions?.webPreferences?.webviewTag === false &&
        first.state.windowOptions?.webPreferences?.additionalArguments?.includes(
          `--hanging-out-origin=${DESKTOP_ORIGIN}`,
        ),
      JSON.stringify(first.state.windowOptions?.webPreferences),
    );
    check(
      'desktop origin helpers use the fixed origin unless a valid dev URL is set',
      resolveDesktopOrigin('') === DESKTOP_ORIGIN &&
        resolveDesktopOrigin('http://localhost:5173/') === 'http://localhost:5173' &&
        isUrlForOrigin(`${DESKTOP_ORIGIN}/?view=live`, DESKTOP_ORIGIN) === true &&
        isUrlForOrigin('http://localhost:5173/', DESKTOP_ORIGIN) === false,
      JSON.stringify({
        empty: resolveDesktopOrigin(''),
        dev: resolveDesktopOrigin('http://localhost:5173/'),
      }),
    );

    const realWindow = global.window;
    const originArg = `--hanging-out-origin=${DESKTOP_ORIGIN}`;
    process.argv.push(originArg);
    global.window = { location: { origin: DESKTOP_ORIGIN } };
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
    check(
      'preload exposes config folder and sample file helpers',
      typeof desktopApi?.openConfigFolder === 'function' && typeof desktopApi?.createSampleConfig === 'function',
      JSON.stringify(Object.keys(desktopApi || {})),
    );
    const folderResult = await desktopApi.openConfigFolder();
    const sampleResult = await desktopApi.createSampleConfig();
    const sampleText = fs.existsSync(expectedConfigFile) ? fs.readFileSync(expectedConfigFile, 'utf8') : '';
    first.state.openPathError = 'No file manager';
    const folderFailure = await desktopApi.openConfigFolder();
    first.state.openPathError = '';
    check(
      'config help opens the user data folder and creates a sample config.env',
      folderResult?.ok === true &&
        folderResult.path === path.dirname(expectedConfigFile) &&
        first.state.openedPaths[0] === path.dirname(expectedConfigFile) &&
        sampleResult?.ok === true &&
        sampleResult.created === true &&
        sampleResult.path === expectedConfigFile &&
        sampleText.includes('TWITCH_CLIENT_ID=') &&
        sampleText.includes('TWITCH_CLIENT_SECRET=') &&
        sampleText.includes('https://dev.twitch.tv/console/apps') &&
        first.state.invokedIpc.some(([channel]) => channel === 'desktop:open-config-folder') &&
        first.state.invokedIpc.some(([channel]) => channel === 'desktop:create-sample-config') &&
        folderFailure?.ok === false &&
        folderFailure.error === 'No file manager',
      JSON.stringify({ folderResult, sampleResult, sampleText, invoked: first.state.invokedIpc }),
    );
    fs.writeFileSync(expectedConfigFile, 'TWITCH_CLIENT_ID=keep-me\n');
    const secondSample = await desktopApi.createSampleConfig();
    const deniedFolder = await first.state.handledIpc['desktop:open-config-folder']?.({ sender: {} });
    const deniedSample = await first.state.handledIpc['desktop:create-sample-config']?.({ sender: {} });
    check(
      'config help never overwrites an existing config.env and rejects other windows',
      secondSample?.ok === true &&
        secondSample.created === false &&
        fs.readFileSync(expectedConfigFile, 'utf8') === 'TWITCH_CLIENT_ID=keep-me\n' &&
        deniedFolder?.ok === false &&
        deniedSample?.ok === false &&
        fs.readFileSync(expectedConfigFile, 'utf8') === 'TWITCH_CLIENT_ID=keep-me\n',
      JSON.stringify({ secondSample, deniedFolder, deniedSample }),
    );
    check(
      'preload exposes desktop system theme helpers',
      typeof desktopApi?.getSystemTheme === 'function' &&
        typeof desktopApi?.onSystemThemeChange === 'function' &&
        typeof desktopApi?.setWindowBackground === 'function',
      JSON.stringify(Object.keys(desktopApi || {})),
    );
    const preloadedSystemTheme = desktopApi.getSystemTheme();
    const pushedSystemThemes = [];
    const stopSystemTheme = desktopApi.onSystemThemeChange((isDark) => pushedSystemThemes.push(isDark));
    for (const handler of first.state.ipcRendererHandlers['desktop:system-theme-changed'] || []) handler({}, false);
    for (const handler of first.state.ipcRendererHandlers['desktop:system-theme-changed'] || []) handler({}, true);
    for (const handler of first.state.ipcRendererHandlers['desktop:system-theme-changed'] || []) handler({}, false);
    stopSystemTheme?.();
    for (const handler of first.state.ipcRendererHandlers['desktop:system-theme-changed'] || []) handler({}, true);
    const latestPreloadedTheme = desktopApi.getSystemTheme();
    desktopApi.setWindowBackground(darkWindowBackground);
    desktopApi.setWindowBackground('red');
    check(
      'preload reads the initial theme synchronously, listens for changes, and applies the window background',
      preloadedSystemTheme === false &&
        latestPreloadedTheme === true &&
        JSON.stringify(pushedSystemThemes) === JSON.stringify([true, false]) &&
        first.state.sentSync.some(([channel]) => channel === 'desktop:get-system-theme') &&
        first.state.sentIpc.filter(([channel]) => channel === 'desktop:set-window-background').length === 1 &&
        first.state.sentIpc.some(([channel, value]) => channel === 'desktop:set-window-background' && value === darkWindowBackground),
      JSON.stringify({ preloadedSystemTheme, latestPreloadedTheme, pushedSystemThemes, sentSync: first.state.sentSync, sent: first.state.sentIpc }),
    );
    delete require.cache[require.resolve(preloadPath)];
    first.state.exposed = {};
    global.window = { location: { origin: 'https://www.twitch.tv' } };
    require(preloadPath);
    const wwwTwitchBridgeExposed = Boolean(first.state.exposed.desktop);
    delete require.cache[require.resolve(preloadPath)];
    first.state.exposed = {};
    global.window = { location: { origin: 'https://id.twitch.tv' } };
    require(preloadPath);
    const idTwitchBridgeExposed = Boolean(first.state.exposed.desktop);
    delete require.cache[require.resolve(preloadPath)];
    first.state.exposed = {};
    global.window = { location: { origin: 'http://localhost:5173' } };
    require(preloadPath);
    const otherLocalOriginExposed = Boolean(first.state.exposed.desktop);
    delete require.cache[require.resolve(preloadPath)];
    const originArgIndex = process.argv.lastIndexOf(originArg);
    if (originArgIndex >= 0) process.argv.splice(originArgIndex, 1);
    if (realWindow === undefined) delete global.window;
    else global.window = realWindow;
    check(
      'desktop helpers are not exposed to Twitch sign-in pages or other local origins',
      wwwTwitchBridgeExposed === false &&
        idTwitchBridgeExposed === false &&
        otherLocalOriginExposed === false &&
        (first.state.ipcRendererHandlers['desktop:system-theme-changed']?.length ?? 0) === 1 &&
        first.state.sentSync.length === 1,
      JSON.stringify({
        exposed: Object.keys(first.state.exposed.desktop || {}),
        themeListeners: first.state.ipcRendererHandlers['desktop:system-theme-changed']?.length,
        syncReads: first.state.sentSync.length,
      }),
    );

    if (first.state.loadedUrls.length > 0) {
      let response = await fetch(`${DESKTOP_ORIGIN}/api/meta?origin=${encodeURIComponent('https://attacker.example')}`);
      const meta = await response.json();
      check('running desktop main serves desktop metadata on the fixed port', response.status === 200 && meta.desktop === true, JSON.stringify(meta));
      check(
        'running desktop main reports the exact isolated test callback address',
        meta.callbackUrl === DESKTOP_CALLBACK_URL &&
          meta.callbackUrl === `http://localhost:${DESKTOP_PORT}/api/twitch/import/callback` &&
          DESKTOP_PORT === isolatedDesktopPort,
        meta.callbackUrl,
      );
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

    // ---------- Native system theme updates ----------
    const systemThemeCalls = () =>
      first.state.sentToWindow
        .filter(([channel]) => channel === 'desktop:system-theme-changed')
        .map(([, value]) => value);
    const readNativeSystemTheme = () => {
      const event = { returnValue: undefined };
      for (const handler of first.state.ipcHandlers['desktop:get-system-theme'] || []) handler(event);
      return event.returnValue;
    };
    check(
      'the desktop preload can read the current native system theme synchronously',
      first.state.ipcHandlers['desktop:get-system-theme']?.length === 1 && readNativeSystemTheme() === false,
      JSON.stringify({ handlerCount: first.state.ipcHandlers['desktop:get-system-theme']?.length, result: readNativeSystemTheme() }),
    );
    first.state.nativeTheme.shouldUseDarkColors = true;
    for (const handler of first.state.nativeTheme.handlers.updated || []) handler();
    check(
      'a system theme change is pushed to the desktop window',
      systemThemeCalls().at(-1) === true,
      JSON.stringify(systemThemeCalls()),
    );
    first.state.nativeTheme.shouldUseDarkColors = false;
    for (const handler of first.state.windowHandlers.show || []) handler();
    check(
      'showing the desktop window re-sends the current system theme',
      systemThemeCalls().at(-1) === false,
      JSON.stringify(systemThemeCalls()),
    );
    first.state.nativeTheme.shouldUseDarkColors = true;
    for (const handler of first.state.windowHandlers.focus || []) handler();
    check(
      'bringing the desktop window back into focus re-sends the current system theme',
      systemThemeCalls().at(-1) === true,
      JSON.stringify(systemThemeCalls()),
    );
    check(
      'the synchronous system theme read returns the latest native value',
      readNativeSystemTheme() === true,
      String(readNativeSystemTheme()),
    );
    const validSender = first.state.window.webContents;
    for (const handler of first.state.ipcHandlers['desktop:set-window-background'] || []) {
      handler({ sender: validSender }, darkWindowBackground);
      handler({ sender: validSender }, 'red');
      handler({ sender: validSender }, '#12345');
      handler({ sender: {} }, lightWindowBackground);
      handler({}, lightWindowBackground);
    }
    check(
      'the renderer can update the native window background only with a valid color from the app window',
      JSON.stringify(first.state.windowBackgrounds) === JSON.stringify([darkWindowBackground]),
      JSON.stringify(first.state.windowBackgrounds),
    );

    // ---------- Desktop window hardening ----------
    const navigate = (eventName, url) => {
      let prevented = false;
      for (const handler of first.state.webContentsHandlers[eventName] || []) {
        handler(
          {
            preventDefault: () => {
              prevented = true;
            },
          },
          url,
        );
      }
      return prevented;
    };
    const linksBeforeHardening = first.state.openedExternal.length;
    check(
      'the app window allows navigation inside its local origin',
      navigate('will-navigate', `${DESKTOP_ORIGIN}/?view=live`) === false &&
        navigate('will-redirect', `${DESKTOP_ORIGIN}/api/twitch/import/callback?import=ok`) === false,
      JSON.stringify(first.state.webContentsHandlers),
    );
    check(
      'the app window blocks navigation to other sites and script links',
      navigate('will-navigate', 'https://attacker.example/') === true &&
        navigate('will-navigate', 'javascript:alert(1)') === true &&
        navigate('will-redirect', 'https://attacker.example/redirect') === true &&
        !first.state.openedExternal.includes('https://attacker.example/') &&
        !first.state.openedExternal.includes('https://attacker.example/redirect'),
      JSON.stringify(first.state.openedExternal.slice(linksBeforeHardening)),
    );
    check(
      'Twitch links that try to replace the app window open in the default browser',
      navigate('will-navigate', 'https://twitch.tv/lunarae') === true &&
        first.state.openedExternal.includes('https://twitch.tv/lunarae'),
      JSON.stringify(first.state.openedExternal.slice(linksBeforeHardening)),
    );
    check(
      'Twitch follow import may sign in on Twitch and returns to the local callback',
      navigate('will-navigate', `${DESKTOP_ORIGIN}/api/twitch/import/start`) === false &&
        navigate('will-redirect', 'https://id.twitch.tv/oauth2/authorize?client_id=test') === false &&
        navigate('will-redirect', 'https://www.twitch.tv/login') === false &&
        navigate('will-navigate', 'https://passport.twitch.tv/protected_login') === false &&
        navigate('will-redirect', `${DESKTOP_ORIGIN}/api/twitch/import/callback?code=abc&state=xyz`) === false &&
        navigate('will-navigate', 'https://twitch.tv/lunarae') === true &&
        first.state.openedExternal.at(-1) === 'https://twitch.tv/lunarae',
      JSON.stringify(first.state.openedExternal.slice(linksBeforeHardening)),
    );
    const twitchPopup = first.state.windowOpenHandler?.({ url: 'https://twitch.tv/lunarae' });
    const blockedPopup = first.state.windowOpenHandler?.({ url: 'https://attacker.example/popup' });
    check(
      'new in-app windows stay closed while Twitch links open outside',
      twitchPopup?.action === 'deny' &&
        blockedPopup?.action === 'deny' &&
        first.state.openedExternal.includes('https://twitch.tv/lunarae') &&
        !first.state.openedExternal.includes('https://attacker.example/popup'),
      JSON.stringify(first.state.openedExternal.slice(linksBeforeHardening)),
    );
    const requestPermission = (permission, url = `${DESKTOP_ORIGIN}/`) => {
      let allowed = null;
      first.state.permissionRequestHandler?.(
        { getURL: () => url },
        permission,
        (value) => {
          allowed = value;
        },
        { requestingUrl: url },
      );
      return allowed;
    };
    const checkPermission = (permission, origin = DESKTOP_ORIGIN) =>
      first.state.permissionCheckHandler?.({ getURL: () => `${origin}/` }, permission, origin, {});
    check(
      'the app window allows notifications and clipboard writes only from its own origin',
      typeof first.state.permissionRequestHandler === 'function' &&
        typeof first.state.permissionCheckHandler === 'function' &&
        requestPermission('notifications') === true &&
        requestPermission('clipboard-sanitized-write') === true &&
        requestPermission('media') === false &&
        requestPermission('geolocation') === false &&
        requestPermission('notifications', 'https://attacker.example/') === false &&
        checkPermission('notifications') === true &&
        checkPermission('clipboard-sanitized-write') === true &&
        checkPermission('media') === false &&
        checkPermission('geolocation') === false &&
        checkPermission('notifications', 'https://attacker.example') === false,
      JSON.stringify({
        requestNotifications: requestPermission('notifications'),
        requestClipboard: requestPermission('clipboard-sanitized-write'),
        requestMedia: requestPermission('media'),
        requestGeolocation: requestPermission('geolocation'),
        requestForeign: requestPermission('notifications', 'https://attacker.example/'),
        checkNotifications: checkPermission('notifications'),
        checkClipboard: checkPermission('clipboard-sanitized-write'),
        checkMedia: checkPermission('media'),
        checkForeign: checkPermission('notifications', 'https://attacker.example'),
      }),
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
    // The first fake main still holds the isolated test port. A second desktop start
    // must explain the port problem instead of silently using a random port.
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
      'the busy-port dialog names the desktop port and tells the user what to do',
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
