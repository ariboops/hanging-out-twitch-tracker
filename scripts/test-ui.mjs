// Repeatable UI checks for the Current Hangout card, copy, End, Undo, and update settings.
// Runs the real React app in happy-dom against a small in-memory API, with no dev server needed.
// Run: npm run test:ui
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Window } from 'happy-dom';
import { createServer } from 'vite';
import {
  LEFT_COLUMN_WIDTH,
  MIN_WORKSPACE_WIDTH_PX,
  RIGHT_COLUMN_WIDTH,
  SIDE_COLUMN_STORAGE_KEY,
  computeSideLayout,
  normalizeSidePrefs,
} from '../shared/layout.mjs';
import { AVATAR_OPTIONS, AVATAR_SEED_COUNT, makeAvatar } from '../shared/avatars.mjs';
import { NICKNAME_MAX, normalizeNickname } from '../shared/nickname.mjs';
import { RECAP_WINDOW_MS } from '../shared/recap.mjs';
import {
  PALETTE_THEME_IDS,
  SYSTEM_DARK_THEME,
  SYSTEM_LIGHT_THEME,
  SYSTEM_THEME,
  THEME_CACHE_KEY,
  THEME_IDS,
  THEME_OPTIONS,
  normalizeTheme,
  resolveTheme,
  themeBackground,
  themeColor,
} from '../shared/themes.mjs';
import { getDemoAccountPayload } from './demo-account-fixture.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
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

const window = new Window({ url: 'http://127.0.0.1:4173/' });
const darkScheme = { matches: false };
const darkSchemeListeners = new Set();
const nativeMatchMedia = window.matchMedia.bind(window);
window.matchMedia = (query) => {
  if (query === '(prefers-color-scheme: dark)') {
    return {
      get matches() {
        return darkScheme.matches;
      },
      media: query,
      onchange: null,
      addEventListener: (type, listener) => {
        if (type === 'change') darkSchemeListeners.add(listener);
      },
      removeEventListener: (type, listener) => {
        if (type === 'change') darkSchemeListeners.delete(listener);
      },
      addListener: (listener) => darkSchemeListeners.add(listener),
      removeListener: (listener) => darkSchemeListeners.delete(listener),
      dispatchEvent: () => true,
    };
  }
  return nativeMatchMedia(query);
};
globalThis.window = window;
globalThis.document = window.document;
globalThis.HTMLElement = window.HTMLElement;
// Background polling and clock ticks can overlap React act checks; the checks do not need them.
window.setInterval = () => 0;
window.clearInterval = () => {};
Object.defineProperty(globalThis, 'navigator', { value: window.navigator, configurable: true, writable: true });
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const clipboardWrites = [];
Object.defineProperty(window.navigator, 'clipboard', {
  value: {
    writeText: async (text) => {
      clipboardWrites.push(text);
    },
  },
  configurable: true,
});
window.isSecureContext = true;

const now = Date.now();
const demo = getDemoAccountPayload(now);
let user = demo.user;
let streamers = demo.streamers;
let weeklyRecap = demo.weeklyRecap;
let hangout = null;
let lurks = [null, null];
let undo = null;
const countedStreams = new Map();
const undoStack = [];
const nicknameRequests = [];
const registerRequests = [];
const resetRequests = [];
const resetConfirms = [];
let updateResponse = {
  configured: true,
  currentVersion: '1.0.0',
  latestVersion: '1.2.0',
  url: 'https://github.com/ariboops/hanging-out-twitch-tracker/releases/tag/v1.2.0',
  notes: 'A newer version is ready.',
  updateAvailable: true,
};

function jsonResponse(status, data) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function cloneStreamers() {
  return streamers.map((streamer) => ({ ...streamer }));
}

function payload() {
  return {
    user,
    streamers,
    hangout,
    lurks,
    weeklyRecap: { ...weeklyRecap, range: user.recapRange },
    mode: 'demo',
    liveSync: null,
    undo,
  };
}

function saveSnapshot(label) {
  undoStack.push({
    label,
    hangout: hangout ? { ...hangout } : null,
    lurks: lurks.map((lurk) => (lurk ? { ...lurk } : null)),
    streamers: cloneStreamers(),
    weeklyRecap: { ...weeklyRecap },
  });
  if (undoStack.length > 10) undoStack.splice(0, undoStack.length - 10);
  return undoStack[undoStack.length - 1];
}

globalThis.fetch = async (input, init = {}) => {
  const url = typeof input === 'string' ? input : input.url;
  const method = (init.method || 'GET').toUpperCase();

  if (url.startsWith('/api/meta')) {
    return jsonResponse(200, {
      mode: 'demo',
      twitchConfigured: false,
      twitchClientIdRead: false,
      twitchClientSecretRead: false,
      configFileFound: false,
      demoAvailable: true,
      desktop: false,
      callbackUrl: 'http://127.0.0.1:4173/api/twitch/import/callback',
    });
  }
  if (url === '/api/watchlist' && method === 'GET') {
    return jsonResponse(200, payload());
  }
  if (url === '/api/history' && method === 'GET') {
    return jsonResponse(200, {
      wrap: { ...weeklyRecap, range: user.recapRange },
      events: [],
      retentionDays: 60,
    });
  }
  if (url === '/api/update' && method === 'GET') {
    return jsonResponse(200, updateResponse);
  }
  if (url === '/api/undo' && method === 'POST') {
    if (undoStack.length === 0) return jsonResponse(410, { error: 'There is nothing to undo right now.' });
    const restored = undoStack.pop();
    undo = undoStack.length > 0 ? { label: undoStack[undoStack.length - 1].label } : null;
    hangout = restored.hangout;
    lurks = restored.lurks ?? [null, null];
    streamers = restored.streamers;
    weeklyRecap = restored.weeklyRecap;
    return jsonResponse(200, { undone: true, undoneLabel: restored.label, ...payload() });
  }
  if (url === '/api/hangout/end' && method === 'POST') {
    if (hangout) {
      saveSnapshot('Ended hangout');
      hangout = null;
      undo = { label: 'Ended hangout' };
    }
    return jsonResponse(200, { hangout: null, undo });
  }
  const watchMatch = url.match(/^\/api\/watchlist\/([^/]+)\/watch$/);
  if (watchMatch && method === 'POST') {
    const login = decodeURIComponent(watchMatch[1]);
    const index = streamers.findIndex((streamer) => streamer.login === login);
    if (index < 0) return jsonResponse(404, { error: 'Streamer not found.' });
    const watched = streamers[index];
    const body = JSON.parse(init.body || '{}');
    const rawReplaceSlot = body.replaceSlot;
    let replaceSlot = null;
    if (rawReplaceSlot !== undefined && rawReplaceSlot !== null) {
      if (rawReplaceSlot !== 1 && rawReplaceSlot !== 2) {
        return jsonResponse(400, { error: 'Lurk slot must be 1 or 2.' });
      }
      replaceSlot = rawReplaceSlot;
    }
    const visitedThisWeek =
      Boolean(watched.lastVisitedAt) && now - Date.parse(watched.lastVisitedAt) <= RECAP_WINDOW_MS;
    const startsHangout = !hangout || hangout.login !== login;
    let nextLurks = lurks.map((lurk) => (lurk ? { ...lurk } : null));
    if (startsHangout) {
      if (replaceSlot !== null) {
        if (!nextLurks[replaceSlot - 1]) {
          return jsonResponse(409, { error: `Lurk ${replaceSlot} is already empty.` });
        }
        nextLurks = nextLurks.map((lurk, lurkIndex) => (lurkIndex === replaceSlot - 1 ? null : lurk));
      }
      nextLurks = nextLurks.map((lurk) => (lurk?.login === login ? null : lurk));
      if (nextLurks.filter(Boolean).length > 1) {
        return jsonResponse(409, {
          error: 'Two lurks are active. Choose which lurk to replace when you start a hangout.',
        });
      }
    }
    saveSnapshot(`Watched ${watched.displayName}`);
    const at = new Date().toISOString();
    const updated = { ...watched, lastVisitedAt: at };
    streamers = streamers.map((streamer, streamerIndex) => (streamerIndex === index ? updated : streamer));
    if (startsHangout) {
      lurks = nextLurks;
      hangout = { login, startedAt: at };
      weeklyRecap = { ...weeklyRecap, hangouts: weeklyRecap.hangouts + 1 };
    }
    if (!visitedThisWeek) weeklyRecap = { ...weeklyRecap, friendsVisited: weeklyRecap.friendsVisited + 1 };
    undo = { label: `Watched ${watched.displayName}` };
    return jsonResponse(200, {
      streamer: updated,
      hangout,
      lurks,
      statement: `currently hanging out at https://twitch.tv/${login}`,
      undo,
      weeklyRecap,
    });
  }
  const countLurkStream = (streamer) => {
    if (!streamer.isLive || countedStreams.get(streamer.login) === streamer.liveStartedAt) return streamer;
    countedStreams.set(streamer.login, streamer.liveStartedAt);
    const current = (streamer.streamStreak ?? 0) + 1;
    return {
      ...streamer,
      streamStreak: current,
      streamStreakBest: Math.max(streamer.streamStreakBest ?? 0, current),
    };
  };
  const lurkMatch = url.match(/^\/api\/watchlist\/([^/]+)\/lurk$/);
  if (lurkMatch && method === 'POST') {
    const login = decodeURIComponent(lurkMatch[1]);
    const index = streamers.findIndex((streamer) => streamer.login === login);
    if (index < 0) return jsonResponse(404, { error: 'Streamer not found.' });
    const lurked = streamers[index];
    const statement = `currently lurking at https://twitch.tv/${login}`;
    if (hangout?.login === login) {
      return jsonResponse(409, { error: 'You are already hanging out with this streamer. End the hangout before you lurk.' });
    }
    const existingSlot = lurks.findIndex((lurk) => lurk?.login === login);
    if (existingSlot >= 0) {
      const streakUpdated = countLurkStream(lurked);
      if (streakUpdated !== lurked) {
        streamers = streamers.map((streamer, streamerIndex) => (streamerIndex === index ? streakUpdated : streamer));
      }
      return jsonResponse(200, {
        streamer: streakUpdated,
        lurks,
        lurkSlot: existingSlot + 1,
        alreadyLurking: true,
        statement,
        undo,
        weeklyRecap,
      });
    }
    const activeCount = lurks.filter(Boolean).length;
    if (hangout) {
      if (activeCount >= 1) {
        return jsonResponse(409, {
          error: 'You can hang out and lurk on only one other stream. End your lurk first.',
        });
      }
    } else if (activeCount >= 2) {
      return jsonResponse(409, { error: 'Both lurk slots are full. End one lurk first.' });
    }
    const slot = lurks[0] === null ? 0 : lurks[1] === null ? 1 : -1;
    if (slot < 0) return jsonResponse(409, { error: 'Both lurk slots are full. End one lurk first.' });
    saveSnapshot(`Lurked on ${lurked.displayName}`);
    const at = new Date().toISOString();
    const updated = countLurkStream({ ...lurked, lastLurkedAt: at });
    streamers = streamers.map((streamer, streamerIndex) => (streamerIndex === index ? updated : streamer));
    lurks = lurks.map((lurk) => (lurk ? { ...lurk } : null));
    lurks[slot] = { login, startedAt: at };
    weeklyRecap = { ...weeklyRecap, lurks: weeklyRecap.lurks + 1 };
    undo = { label: `Lurked on ${lurked.displayName}` };
    return jsonResponse(200, {
      streamer: updated,
      lurks,
      lurkSlot: slot + 1,
      alreadyLurking: false,
      statement,
      undo,
      weeklyRecap,
    });
  }
  const endLurkMatch = url.match(/^\/api\/lurk\/([12])\/end$/);
  if (endLurkMatch && method === 'POST') {
    const slotIndex = Number(endLurkMatch[1]) - 1;
    const entry = lurks[slotIndex];
    if (!entry) return jsonResponse(409, { error: `Lurk ${slotIndex + 1} is already empty.` });
    const lurked = streamers.find((streamer) => streamer.login === entry.login);
    const label = `Ended lurk on ${lurked?.displayName ?? entry.login}`;
    saveSnapshot(label);
    lurks = lurks.map((lurk) => (lurk ? { ...lurk } : null));
    lurks[slotIndex] = null;
    undo = { label };
    return jsonResponse(200, { lurks, undo });
  }
  if (url === '/api/auth/password-reset/request' && method === 'POST') {
    const body = JSON.parse(init.body || '{}');
    resetRequests.push(body);
    return jsonResponse(200, {
      message: 'If that account has an email address, a reset link is on its way. Check your inbox and spam folder.',
    });
  }
  if (url === '/api/auth/password-reset/confirm' && method === 'POST') {
    const body = JSON.parse(init.body || '{}');
    resetConfirms.push(body);
    return jsonResponse(200, { user });
  }
  if (url === '/api/auth/register' && method === 'POST') {
    const body = JSON.parse(init.body || '{}');
    registerRequests.push(body);
    return jsonResponse(201, {
      user: {
        id: 'new-fun-pal',
        username: body.username,
        displayName: body.displayName,
        email: body.email || null,
        avatarSeed: body.avatarSeed,
        avatarUrl: makeAvatar(body.displayName, body.avatarSeed),
      },
    });
  }
  if (url === '/api/me' && method === 'PATCH') {
    const body = JSON.parse(init.body || '{}');
    user = { ...user, ...body };
    if ('avatarSeed' in body || 'displayName' in body) {
      user.avatarUrl = makeAvatar(user.displayName, user.avatarSeed);
    }
    return jsonResponse(200, { user });
  }
  const patchMatch = url.match(/^\/api\/watchlist\/([^/]+)$/);
  if (patchMatch && method === 'PATCH') {
    const login = decodeURIComponent(patchMatch[1]);
    const index = streamers.findIndex((streamer) => streamer.login === login);
    if (index < 0) return jsonResponse(404, { error: 'That streamer is not on your watchlist.' });
    const watched = streamers[index];
    const body = JSON.parse(init.body || '{}');
    if (typeof body.nickname === 'string') {
      const nickname = normalizeNickname(body.nickname).slice(0, NICKNAME_MAX);
      nicknameRequests.push({ login, nickname });
      const snapshot = saveSnapshot(`Changed nickname for ${watched.displayName}`);
      const updated = { ...watched, nickname: nickname || null };
      streamers = streamers.map((streamer, streamerIndex) => (streamerIndex === index ? updated : streamer));
      undo = { label: snapshot.label };
      return jsonResponse(200, { streamer: updated, undo });
    }
    return jsonResponse(400, { error: 'Send either favorite or nickname.' });
  }
  return jsonResponse(404, { error: `Unexpected test request: ${method} ${url}` });
};

let vite = null;
let root = null;
let container = null;
let pageError = '';
let act = null;

async function waitFor(condition, message, timeout = 5000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (condition()) return;
    await act(async () => {
      await wait(20);
    });
  }
  throw new Error(`Timed out waiting for ${message}.`);
}

function normalizedText(node) {
  return (node?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

function markupText(html) {
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.])/g, '$1')
    .trim();
}

try {
  const React = await import('react');
  const { createRoot } = await import('react-dom/client');
  act = React.act ?? (await import('react-dom/test-utils')).act;

  vite = await createServer({
    root: ROOT,
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'error',
  });
  const { default: App } = await vite.ssrLoadModule('/src/App.tsx');
  const themeLib = await vite.ssrLoadModule('/src/lib/theme.ts');
  const { formatAverageStream, formatCount, formatUsualStart, predictStreamEnd } =
    await vite.ssrLoadModule('/src/lib/format.ts');
  const { AuthScreen } = await vite.ssrLoadModule('/src/components/AuthScreen.tsx');
  const { SettingsModal } = await vite.ssrLoadModule('/src/components/SettingsModal.tsx');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const authMarkup = renderToStaticMarkup(
    React.createElement(AuthScreen, {
      meta: {
        mode: 'demo',
        twitchConfigured: false,
        demoAvailable: true,
        desktop: false,
        callbackUrl: 'http://localhost/api/twitch/import/callback',
      },
      onAuthed: async () => {},
      pushToast: () => {},
    }),
  );
  const previewMarkup = authMarkup.match(/<div class="hero-preview"[\s\S]*?<\/div><ul class="hero-features"/)?.[0] ?? '';
  check(
    'the sign-in preview uses red dots instead of LIVE stamps beside sample names',
    !/live-tag|>LIVE</.test(authMarkup) &&
      (previewMarkup.match(/class="preview-live-dot"/g)?.length ?? 0) === 4 &&
      previewMarkup.includes('class="hero-preview-time"') &&
      previewMarkup.includes('2:14:08'),
    JSON.stringify({
      dots: previewMarkup.match(/class="preview-live-dot"/g)?.length ?? 0,
      hasLiveTag: /live-tag|>LIVE</.test(authMarkup),
    }),
  );

  check(
    'the sign-in screen does not show the Twitch key check',
    !authMarkup.includes('key-check') && !markupText(authMarkup).includes('Twitch key check'),
    authMarkup.slice(0, 300),
  );

  const renderSettings = (meta) =>
    renderToStaticMarkup(
      React.createElement(SettingsModal, {
        open: true,
        onClose: () => {},
        meta,
        user: demo.user,
        mode: 'demo',
        systemTheme: SYSTEM_LIGHT_THEME,
        onThemePreview: () => {},
        onUpdated: () => {},
        onDemoData: () => {},
        onOpenImport: () => {},
        pushToast: () => {},
      }),
    );
  const settingsKeyCheckFirst = (markup) => /<form[^>]*class="settings-form"[^>]*><section class="key-check"/.test(markup);

  const readySettingsMarkup = renderSettings({
    mode: 'twitch',
    twitchConfigured: true,
    twitchClientIdRead: true,
    twitchClientSecretRead: true,
    configFileFound: true,
    configFile: 'C:\\Users\\friend\\AppData\\Roaming\\Hanging Out\\config.env',
    demoAvailable: true,
    desktop: true,
    emailResetAvailable: false,
    callbackUrl: 'http://localhost/api/twitch/import/callback',
  });
  const readySettingsText = markupText(readySettingsMarkup);
  check(
    'Settings shows the key check at the top with config.env and both keys read',
    settingsKeyCheckFirst(readySettingsMarkup) &&
      readySettingsText.includes('Twitch key check') &&
      readySettingsText.includes('config.env Found') &&
      readySettingsText.includes('TWITCH_CLIENT_ID Read') &&
      readySettingsText.includes('TWITCH_CLIENT_SECRET Read') &&
      readySettingsText.includes('Ready'),
    readySettingsText.slice(0, 500),
  );

  const partialSettingsMarkup = renderSettings({
    mode: 'demo',
    twitchConfigured: false,
    twitchClientIdRead: true,
    twitchClientSecretRead: false,
    configFileFound: true,
    configFile: 'C:\\Users\\friend\\AppData\\Roaming\\Hanging Out\\config.env',
    demoAvailable: true,
    desktop: true,
    emailResetAvailable: false,
    callbackUrl: 'http://localhost/api/twitch/import/callback',
  });
  const partialSettingsText = markupText(partialSettingsMarkup);
  check(
    'the Settings key check names a missing Twitch key and tells the user to restart',
    settingsKeyCheckFirst(partialSettingsMarkup) &&
      partialSettingsText.includes('config.env Found') &&
      partialSettingsText.includes('TWITCH_CLIENT_ID Read') &&
      partialSettingsText.includes('TWITCH_CLIENT_SECRET Missing') &&
      partialSettingsText.includes('Check keys') &&
      partialSettingsText.includes('Check both key names in config.env, then restart Hanging Out.'),
    partialSettingsText.slice(0, 600),
  );

  const missingFileMarkup = renderSettings({
    mode: 'demo',
    twitchConfigured: false,
    twitchClientIdRead: false,
    twitchClientSecretRead: false,
    configFileFound: false,
    configFile: 'C:\\Users\\friend\\AppData\\Roaming\\Hanging Out\\config.env',
    demoAvailable: true,
    desktop: true,
    emailResetAvailable: false,
    callbackUrl: 'http://localhost/api/twitch/import/callback',
  });
  const missingFileText = markupText(missingFileMarkup);
  check(
    'the Settings key check shows when config.env was not found and where to put it',
    settingsKeyCheckFirst(missingFileMarkup) &&
      missingFileText.includes('config.env Not found') &&
      missingFileText.includes('TWITCH_CLIENT_ID Missing') &&
      missingFileText.includes('TWITCH_CLIENT_SECRET Missing') &&
      missingFileText.includes('Save both keys in C:\\Users\\friend\\AppData\\Roaming\\Hanging Out\\config.env, then restart Hanging Out.'),
    missingFileText.slice(0, 600),
  );
  check(
    'the desktop key check shows help and sample actions when config.env is missing',
    missingFileText.includes('Get both keys from your app on the Twitch Developer site.') &&
      missingFileText.includes('Open config folder') &&
      missingFileText.includes('Create sample file') &&
      missingFileText.includes('Twitch apps page'),
    missingFileText.slice(0, 800),
  );
  check(
    'the desktop key check hides the sample button when config.env exists and hides help when keys are ready',
    partialSettingsText.includes('Open config folder') &&
      partialSettingsText.includes('Twitch apps page') &&
      !partialSettingsText.includes('Create sample file') &&
      !readySettingsText.includes('Open config folder') &&
      !readySettingsText.includes('Create sample file'),
    JSON.stringify({ partial: partialSettingsText.slice(0, 700), ready: readySettingsText.slice(0, 300) }),
  );

  // Desktop key-check help calls the Electron bridge for the config folder, sample file and Twitch apps page.
  const helpContainer = document.createElement('div');
  document.body.appendChild(helpContainer);
  const helpRoot = createRoot(helpContainer);
  const helpCalls = { folders: 0, samples: 0, refreshes: 0, urls: [] };
  const previousDesktop = window.desktop;
  window.desktop = {
    isDesktop: true,
    openConfigFolder: async () => {
      helpCalls.folders += 1;
      return { ok: true, path: 'C:\\Users\\friend\\AppData\\Roaming\\Hanging Out' };
    },
    createSampleConfig: async () => {
      helpCalls.samples += 1;
      return { ok: true, created: true, path: 'C:\\Users\\friend\\AppData\\Roaming\\Hanging Out\\config.env' };
    },
    openExternal: (url) => helpCalls.urls.push(url),
  };
  try {
    await act(async () => {
      helpRoot.render(
        React.createElement(SettingsModal, {
          open: true,
          onClose: () => {},
          meta: {
            mode: 'demo',
            twitchConfigured: false,
            twitchClientIdRead: false,
            twitchClientSecretRead: false,
            configFileFound: false,
            configFile: 'C:\\Users\\friend\\AppData\\Roaming\\Hanging Out\\config.env',
            demoAvailable: true,
            desktop: true,
            emailResetAvailable: false,
            callbackUrl: 'http://localhost/api/twitch/import/callback',
          },
          user: demo.user,
          mode: 'demo',
          systemTheme: SYSTEM_LIGHT_THEME,
          onThemePreview: () => {},
          onUpdated: () => {},
          onDemoData: () => {},
          onMetaRefresh: async () => {
            helpCalls.refreshes += 1;
          },
          onOpenImport: () => {},
          pushToast: () => {},
        }),
      );
    });
    const helpButton = (label) =>
      [...helpContainer.querySelectorAll('.key-check button')].find(
        (button) => normalizedText(button) === label,
      );
    await act(async () => {
      helpButton('Open config folder')?.click();
    });
    await waitFor(() => helpCalls.folders === 1, 'the open config folder action');
    await act(async () => {
      helpButton('Create sample file')?.click();
    });
    await waitFor(
      () =>
        normalizedText(helpContainer.querySelector('.key-check-help-status')) === 'Sample config.env created.' &&
        helpCalls.refreshes === 1,
      'the sample config confirmation',
    );
    const helpText = normalizedText(helpContainer.querySelector('.key-check'));
    const sampleStatus = normalizedText(helpContainer.querySelector('.key-check-help-status'));
    const foundRow = helpContainer.querySelector('.key-check-row');
    const foundRowText = {
      label: normalizedText(foundRow?.querySelector('.key-check-label')),
      value: normalizedText(foundRow?.querySelector('.key-check-value')),
    };
    await act(async () => {
      helpButton('Twitch apps page')?.click();
    });
    check(
      'the key check help opens the folder and Twitch apps page and creates a sample config',
      helpCalls.folders === 1 &&
        helpCalls.samples === 1 &&
        helpCalls.refreshes === 1 &&
        JSON.stringify(helpCalls.urls) === JSON.stringify(['https://dev.twitch.tv/console/apps']) &&
        foundRowText.label === 'config.env' &&
        foundRowText.value === 'Found' &&
        helpText.includes(
          'Sample config.env created. Add both keys in C:\\Users\\friend\\AppData\\Roaming\\Hanging Out\\config.env, save it, then restart Hanging Out.',
        ) &&
        sampleStatus === 'Sample config.env created.' &&
        !helpButton('Create sample file'),
      JSON.stringify({ calls: helpCalls, foundRowText, sampleStatus, text: helpText }),
    );
  } finally {
    await act(async () => {
      helpRoot.unmount();
    });
    helpContainer.remove();
    if (previousDesktop === undefined) delete window.desktop;
    else window.desktop = previousDesktop;
  }

  // The signup form shares the avatar picker and sends the chosen seed when creating an account.
  const signupContainer = document.createElement('div');
  document.body.appendChild(signupContainer);
  const signupRoot = createRoot(signupContainer);
  let signupAuthed = 0;
  try {
    await act(async () => {
      signupRoot.render(
        React.createElement(AuthScreen, {
          meta: {
            mode: 'demo',
            twitchConfigured: false,
            demoAvailable: true,
            desktop: false,
            callbackUrl: 'http://localhost/api/twitch/import/callback',
          },
          onAuthed: async () => {
            signupAuthed += 1;
          },
          pushToast: () => {},
        }),
      );
    });
    await act(async () => {
      [...signupContainer.querySelectorAll('.auth-tabs [role="tab"]')]
        .find((button) => normalizedText(button) === 'Create account')
        ?.click();
    });
    const signupAvatarChoices = () => [...signupContainer.querySelectorAll('.avatar-picker .avatar-choice')];
    const signupAvatarCaption = () => normalizedText(signupContainer.querySelector('.avatar-picker-caption'));
    check(
      'the signup form offers the same 16 profile pictures with a live selected name',
      signupAvatarChoices().length === 16 &&
        signupAvatarChoices().filter((button) => button.getAttribute('aria-checked') === 'true').length === 1 &&
        signupAvatarChoices()[0]?.getAttribute('aria-checked') === 'true' &&
        signupAvatarChoices().every(
          (button) => button.getAttribute('tabindex') === (button.getAttribute('aria-checked') === 'true' ? '0' : '-1'),
        ) &&
        signupAvatarCaption() === 'Peach initials' &&
        signupContainer.querySelector('.avatar-picker')?.getAttribute('role') === 'radiogroup',
      JSON.stringify({
        count: signupAvatarChoices().length,
        caption: signupAvatarCaption(),
        role: signupContainer.querySelector('.avatar-picker')?.getAttribute('role'),
      }),
    );
    await act(async () => {
      signupAvatarChoices()
        .find((button) => button.getAttribute('aria-label') === 'Profile picture: Happy Frog')
        ?.click();
    });
    await waitFor(() => signupAvatarCaption() === 'Happy Frog', 'the signup Happy Frog avatar');
    const signupInputs = [...signupContainer.querySelectorAll('.auth-form input')];
    const setSignupInput = (input, value) => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(input, value);
      input.dispatchEvent(new window.Event('input', { bubbles: true }));
    };
    await act(async () => {
      setSignupInput(signupInputs[0], 'Fun Pal');
      setSignupInput(signupInputs[1], 'fun@example.com');
      setSignupInput(signupInputs[2], 'fun_pal');
      setSignupInput(signupInputs[3], 'a-good-password');
    });
    await act(async () => {
      signupContainer.querySelector('.auth-form button[type="submit"]')?.click();
    });
    await waitFor(
      () => registerRequests.length === 1 && signupAuthed === 1,
      'the signup request with the fun avatar',
    );
    check(
      'creating an account sends the chosen fun profile picture',
      registerRequests[0]?.displayName === 'Fun Pal' &&
        registerRequests[0]?.email === 'fun@example.com' &&
        registerRequests[0]?.username === 'fun_pal' &&
        registerRequests[0]?.password === 'a-good-password' &&
        registerRequests[0]?.avatarSeed === 9 &&
        signupAvatarChoices().find((button) => button.getAttribute('aria-checked') === 'true')?.getAttribute('aria-label') ===
          'Profile picture: Happy Frog',
      JSON.stringify({ request: registerRequests[0], authed: signupAuthed }),
    );
  } finally {
    await act(async () => {
      signupRoot.unmount();
    });
    signupContainer.remove();
  }

  // Forgot password: email reset form, then the new-password form opened by a reset link.
  const resetMeta = {
    mode: 'demo',
    twitchConfigured: false,
    demoAvailable: true,
    desktop: false,
    emailResetAvailable: true,
    callbackUrl: 'http://localhost/api/twitch/import/callback',
  };
  const resetContainer = document.createElement('div');
  document.body.appendChild(resetContainer);
  const resetRoot = createRoot(resetContainer);
  const setResetInput = (input, value) => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(input, value);
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
  };
  let resetAuthed = 0;
  let linkRoot = null;
  try {
    await act(async () => {
      resetRoot.render(
        React.createElement(AuthScreen, {
          meta: resetMeta,
          onAuthed: async () => {
            resetAuthed += 1;
          },
          pushToast: () => {},
        }),
      );
    });
    const resetButtons = () => [...resetContainer.querySelectorAll('button')];
    await act(async () => {
      resetButtons()
        .find((button) => normalizedText(button) === 'Forgot password?')
        ?.click();
    });
    check(
      'forgot password shows the email reset form with both reset options',
      normalizedText(resetContainer.querySelector('.auth-card-top h2')) === 'Reset your password' &&
        resetButtons().some((button) => normalizedText(button) === 'Email link') &&
        resetButtons().some((button) => normalizedText(button) === 'Recovery code') &&
        normalizedText(resetContainer.querySelector('.auth-form button[type="submit"]')) === 'Send reset link',
      JSON.stringify({ heading: normalizedText(resetContainer.querySelector('.auth-card-top h2')) }),
    );
    await act(async () => {
      setResetInput(resetContainer.querySelector('.auth-form input'), 'alice@example.com');
    });
    await act(async () => {
      resetContainer.querySelector('.auth-form button[type="submit"]')?.click();
    });
    await waitFor(
      () => resetRequests.length === 1 && Boolean(resetContainer.querySelector('.form-notice')),
      'the email reset request',
    );
    check(
      'email reset request sends the username or email and shows the generic notice',
      resetRequests[0]?.identifier === 'alice@example.com' &&
        /reset link is on its way/.test(normalizedText(resetContainer.querySelector('.form-notice'))),
      JSON.stringify({ request: resetRequests[0] }),
    );
    await act(async () => {
      resetRoot.unmount();
    });

    window.history.replaceState({}, '', '/?reset=link-token-for-ui');
    linkRoot = createRoot(resetContainer);
    await act(async () => {
      linkRoot.render(
        React.createElement(AuthScreen, {
          meta: resetMeta,
          onAuthed: async () => {
            resetAuthed += 1;
          },
          pushToast: () => {},
        }),
      );
    });
    check(
      'a reset link opens the new password form',
      normalizedText(resetContainer.querySelector('.auth-card-top h2')) === 'Choose a new password' &&
        normalizedText(resetContainer.querySelector('.auth-form button[type="submit"]')) === 'Set new password',
      JSON.stringify({ heading: normalizedText(resetContainer.querySelector('.auth-card-top h2')) }),
    );
    await act(async () => {
      setResetInput(resetContainer.querySelector('.auth-form input'), 'a-new-password');
    });
    await act(async () => {
      resetContainer.querySelector('.auth-form button[type="submit"]')?.click();
    });
    await waitFor(() => resetConfirms.length === 1 && resetAuthed === 1, 'the reset link confirm request');
    check(
      'reset link submit sends the token and new password and clears the link from the address',
      resetConfirms[0]?.token === 'link-token-for-ui' &&
        resetConfirms[0]?.newPassword === 'a-new-password' &&
        !window.location.search.includes('reset='),
      JSON.stringify({ confirm: resetConfirms[0], search: window.location.search }),
    );
  } finally {
    if (linkRoot) {
      await act(async () => {
        linkRoot.unmount();
      });
    }
    window.history.replaceState({}, '', '/');
    resetContainer.remove();
  }

  // Forgot password without email reset: recovery code form opens directly, and a shown password hides again.
  const codeOnlyContainer = document.createElement('div');
  document.body.appendChild(codeOnlyContainer);
  const codeOnlyRoot = createRoot(codeOnlyContainer);
  try {
    await act(async () => {
      codeOnlyRoot.render(
        React.createElement(AuthScreen, {
          meta: { ...resetMeta, emailResetAvailable: false },
          onAuthed: async () => {},
          pushToast: () => {},
        }),
      );
    });
    const codeOnlyButtons = () => [...codeOnlyContainer.querySelectorAll('button')];
    await act(async () => {
      codeOnlyButtons()
        .find((button) => normalizedText(button) === 'Forgot password?')
        ?.click();
    });
    const codeOnlyPassword = () => codeOnlyContainer.querySelector('.password-wrap input');
    check(
      'forgot password opens the recovery code form directly when email reset is off',
      normalizedText(codeOnlyContainer.querySelector('.auth-card-top h2')) === 'Reset your password' &&
        !codeOnlyButtons().some((button) => normalizedText(button) === 'Email link') &&
        [...codeOnlyContainer.querySelectorAll('.field-label')].some(
          (label) => normalizedText(label) === 'Recovery code',
        ),
      JSON.stringify({ buttons: codeOnlyButtons().map((button) => normalizedText(button)) }),
    );
    await act(async () => {
      codeOnlyContainer.querySelector('.password-toggle')?.click();
    });
    check('the password eye button shows the password', codeOnlyPassword()?.getAttribute('type') === 'text');
    await act(async () => {
      codeOnlyButtons()
        .find((button) => normalizedText(button) === 'Back to sign in')
        ?.click();
    });
    check(
      'the password hides again after leaving the reset form',
      codeOnlyPassword()?.getAttribute('type') === 'password' &&
        normalizedText(codeOnlyContainer.querySelector('.auth-form button[type="submit"]')) === 'Sign in',
      JSON.stringify({ type: codeOnlyPassword()?.getAttribute('type') }),
    );
  } finally {
    await act(async () => {
      codeOnlyRoot.unmount();
    });
    codeOnlyContainer.remove();
  }

  const predictionNow = Date.parse('2026-12-25T12:00:00Z');
  const predictionInput = (options = {}) => {
    const {
      liveMinutes = 152,
      avgMinutes = 170,
      isLive = true,
      startedAt = new Date(predictionNow - liveMinutes * 60000).toISOString(),
      avgSeconds = avgMinutes === null ? null : avgMinutes * 60,
    } = options;
    return { isLive, liveStartedAt: startedAt, avgSeconds };
  };
  const soonPrediction = predictStreamEnd(predictionInput(), predictionNow);
  const boundaryPrediction = predictStreamEnd(predictionInput({ liveMinutes: 140, avgMinutes: 170 }), predictionNow);
  const earlyPrediction = predictStreamEnd(predictionInput({ liveMinutes: 139, avgMinutes: 170 }), predictionNow);
  check(
    'a stream in its last 30 minutes gets a rounded likely end estimate',
    soonPrediction?.kind === 'soon' &&
      soonPrediction.minutes === 20 &&
      soonPrediction.label === 'Likely ends in ~20m' &&
      soonPrediction.shortLabel === 'Likely ends ~20m' &&
      soonPrediction.valueLabel === 'In ~20 min' &&
      soonPrediction.title.includes('2h 50m average stream length') &&
      boundaryPrediction?.kind === 'soon' &&
      boundaryPrediction.minutes === 30 &&
      earlyPrediction === null,
    JSON.stringify({ soonPrediction, boundaryPrediction, earlyPrediction }),
  );
  const lastMinutesPrediction = predictStreamEnd(predictionInput({ liveMinutes: 168, avgMinutes: 170 }), predictionNow);
  const exactPrediction = predictStreamEnd(predictionInput({ liveMinutes: 170, avgMinutes: 170 }), predictionNow);
  const gracePrediction = predictStreamEnd(predictionInput({ liveMinutes: 120, avgMinutes: 100 }), predictionNow);
  const overduePrediction = predictStreamEnd(predictionInput({ liveMinutes: 121, avgMinutes: 100 }), predictionNow);
  check(
    'the end estimate becomes any-minute near the average and stops far past it',
    lastMinutesPrediction?.kind === 'any-minute' &&
      lastMinutesPrediction.minutes === null &&
      lastMinutesPrediction.label === 'Likely ending any minute' &&
      lastMinutesPrediction.shortLabel === 'Likely ends soon' &&
      lastMinutesPrediction.valueLabel === 'Any minute' &&
      exactPrediction?.kind === 'any-minute' &&
      gracePrediction?.kind === 'any-minute' &&
      overduePrediction === null,
    JSON.stringify({ lastMinutesPrediction, exactPrediction, gracePrediction, overduePrediction }),
  );
  const missingPredictionCases = [
    predictionInput({ isLive: false }),
    predictionInput({ avgSeconds: null }),
    predictionInput({ avgSeconds: 0 }),
    predictionInput({ startedAt: null }),
    predictionInput({ startedAt: 'not a date' }),
    predictionInput({ liveMinutes: -5 }),
  ].map((input) => predictStreamEnd(input, predictionNow));
  check(
    'the end estimate ignores offline streams and missing or invalid history',
    missingPredictionCases.every((prediction) => prediction === null),
    JSON.stringify(missingPredictionCases),
  );

  container = document.createElement('div');
  container.id = 'root';
  document.body.appendChild(container);
  const themeMeta = document.createElement('meta');
  themeMeta.name = 'theme-color';
  themeMeta.content = '#221a32';
  document.head.appendChild(themeMeta);
  window.addEventListener('error', (event) => {
    pageError ||= String(event.error?.message || event.message || 'Unknown page error');
  });

  root = createRoot(container);
  await act(async () => {
    root.render(React.createElement(App));
  });
  await waitFor(() => container.querySelectorAll('.streamer-row').length === 12, 'the watchlist rows');

  check(
    'the main sidebar no longer shows the Twitch key check',
    !container.querySelector('.sidebar .key-check'),
    JSON.stringify({ count: container.querySelectorAll('.sidebar .key-check').length }),
  );

  // ---------- Stream streaks ----------
  check(
    'the snapshot card shows the top stream streak and its best run',
    normalizedText(container.querySelector('.rail-snapshot-card')).includes('Pixel Pilot: 3-stream streak') &&
      normalizedText(container.querySelector('.rail-snapshot-card')).includes('Best 5') &&
      container.querySelector('.streak-week') === null,
    JSON.stringify({ snapshot: normalizedText(container.querySelector('.rail-snapshot-card')) }),
  );
  check(
    'friends watched live show their stream streak badges',
    normalizedText(container.querySelector('.streamer-row[data-login="pixelpilot"] .visit-streak')) === '3' &&
      normalizedText(container.querySelector('.streamer-row[data-login="lunarae"] .visit-streak')) === '2' &&
      container.querySelector('.streamer-row[data-login="mossy_mic"] .visit-streak') === null,
    JSON.stringify({
      pixelpilot: normalizedText(container.querySelector('.streamer-row[data-login="pixelpilot"] .visit-streak')),
      lunarae: normalizedText(container.querySelector('.streamer-row[data-login="lunarae"] .visit-streak')),
    }),
  );

  // ---------- Adjustable side columns ----------
  const compactLayout = computeSideLayout(1024, {});
  const desktopLayout = computeSideLayout(1440, {});
  const squeezedLayout = computeSideLayout(961, {
    left: LEFT_COLUMN_WIDTH.max,
    right: RIGHT_COLUMN_WIDTH.max,
  });
  const normalizedPrefs = normalizeSidePrefs({ left: 9999, right: 'wide' });
  check(
    'side column sizing keeps the main list usable and clamps broken preferences',
    desktopLayout.left === 276 &&
      desktopLayout.right === 292 &&
      compactLayout.left === 252 &&
      compactLayout.right === 256 &&
      squeezedLayout.left >= LEFT_COLUMN_WIDTH.min &&
      squeezedLayout.right >= RIGHT_COLUMN_WIDTH.min &&
      squeezedLayout.left + squeezedLayout.right + MIN_WORKSPACE_WIDTH_PX <= 961 &&
      normalizedPrefs.left === LEFT_COLUMN_WIDTH.max &&
      normalizedPrefs.right === undefined,
    JSON.stringify({ compactLayout, desktopLayout, squeezedLayout, normalizedPrefs }),
  );

  const leftHandle = () => container.querySelector('.side-resizer-left');
  const rightHandle = () => container.querySelector('.side-resizer-right');
  const shell = () => container.querySelector('.app-shell');
  const toastStack = () => container.querySelector('.toast-stack');
  const savedSidePrefs = () => {
    const raw = window.localStorage.getItem(SIDE_COLUMN_STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  };
  const setView = async (width, height = 900) => {
    await act(async () => {
      window.happyDOM.setViewport({ width, height });
      window.dispatchEvent(new window.Event('resize'));
    });
  };
  const setPrefersDark = async (matches) => {
    darkScheme.matches = matches;
    await act(async () => {
      for (const listener of [...darkSchemeListeners]) {
        listener({ matches, media: '(prefers-color-scheme: dark)' });
      }
    });
  };
  const sendKey = async (handle, key) => {
    await act(async () => {
      handle.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true }));
    });
  };
  const beginDrag = async (handle, clientX) => {
    await act(async () => {
      handle.dispatchEvent(new window.MouseEvent('pointerdown', { clientX, button: 0, bubbles: true }));
    });
  };
  const moveDrag = async (clientX) => {
    await act(async () => {
      window.dispatchEvent(new window.MouseEvent('pointermove', { clientX, bubbles: true }));
    });
  };
  const endDrag = async (clientX) => {
    await act(async () => {
      window.dispatchEvent(new window.MouseEvent('pointerup', { clientX, bubbles: true }));
    });
  };

  await setView(1440, 900);
  await waitFor(
    () =>
      leftHandle()?.getAttribute('aria-valuenow') === '276' &&
      rightHandle()?.getAttribute('aria-valuenow') === '292',
    'the desktop side column defaults',
  );
  check(
    'both side columns have accessible resize handles with sensible limits',
    leftHandle()?.getAttribute('role') === 'separator' &&
      leftHandle()?.getAttribute('aria-orientation') === 'vertical' &&
      leftHandle()?.getAttribute('aria-label') === 'Resize left column' &&
      leftHandle()?.getAttribute('aria-valuemin') === String(LEFT_COLUMN_WIDTH.min) &&
      leftHandle()?.getAttribute('aria-valuemax') === String(LEFT_COLUMN_WIDTH.max) &&
      leftHandle()?.getAttribute('aria-valuenow') === '276' &&
      leftHandle()?.getAttribute('tabindex') === '0' &&
      rightHandle()?.getAttribute('role') === 'separator' &&
      rightHandle()?.getAttribute('aria-label') === 'Resize right column' &&
      rightHandle()?.getAttribute('aria-valuemax') === String(RIGHT_COLUMN_WIDTH.max) &&
      rightHandle()?.getAttribute('aria-valuenow') === '292' &&
      rightHandle()?.getAttribute('tabindex') === '0' &&
      leftHandle()?.getAttribute('aria-describedby') === 'side-resize-help' &&
      rightHandle()?.getAttribute('aria-describedby') === 'side-resize-help' &&
      Boolean(container.querySelector('#side-resize-help')) &&
      (leftHandle()?.getAttribute('title') ?? '').includes('Double-click or press Home to reset') &&
      Boolean(
        leftHandle().compareDocumentPosition(container.querySelector('.workspace')) &
          window.Node.DOCUMENT_POSITION_FOLLOWING,
      ) &&
      Boolean(
        container.querySelector('.workspace').compareDocumentPosition(rightHandle()) &
          window.Node.DOCUMENT_POSITION_FOLLOWING,
      ) &&
      Boolean(
        rightHandle().compareDocumentPosition(container.querySelector('.right-rail')) &
          window.Node.DOCUMENT_POSITION_FOLLOWING,
      ) &&
      shell()?.style.getPropertyValue('--sidebar-width').trim() === '276px' &&
      shell()?.style.getPropertyValue('--rail-width').trim() === '292px' &&
      toastStack()?.style.getPropertyValue('--rail-width').trim() === '292px' &&
      savedSidePrefs() === null,
    JSON.stringify({
      left: leftHandle()?.outerHTML,
      right: rightHandle()?.outerHTML,
      shellStyle: shell()?.getAttribute('style'),
      toastStyle: toastStack()?.getAttribute('style'),
    }),
  );

  await sendKey(leftHandle(), 'ArrowRight');
  await waitFor(
    () => leftHandle()?.getAttribute('aria-valuenow') === '288',
    'the left column to widen with the keyboard',
  );
  await sendKey(rightHandle(), 'ArrowLeft');
  await waitFor(
    () => rightHandle()?.getAttribute('aria-valuenow') === '304',
    'the right column to widen with the keyboard',
  );
  check(
    'arrow keys widen the side columns and save the widths',
    leftHandle()?.getAttribute('aria-valuenow') === '288' &&
      rightHandle()?.getAttribute('aria-valuenow') === '304' &&
      shell()?.style.getPropertyValue('--sidebar-width').trim() === '288px' &&
      shell()?.style.getPropertyValue('--rail-width').trim() === '304px' &&
      toastStack()?.style.getPropertyValue('--rail-width').trim() === '304px' &&
      JSON.stringify(savedSidePrefs()) === JSON.stringify({ left: 288, right: 304 }),
    JSON.stringify({ prefs: savedSidePrefs(), shellStyle: shell()?.getAttribute('style') }),
  );
  await sendKey(rightHandle(), 'ArrowRight');
  await waitFor(
    () => rightHandle()?.getAttribute('aria-valuenow') === '292',
    'the right column to narrow with the keyboard',
  );
  check(
    'ArrowRight narrows the right column',
    rightHandle()?.getAttribute('aria-valuenow') === '292' && savedSidePrefs()?.right === 292,
    JSON.stringify(savedSidePrefs()),
  );
  await sendKey(rightHandle(), 'ArrowLeft');
  await waitFor(() => rightHandle()?.getAttribute('aria-valuenow') === '304', 'the right column to widen again');

  await sendKey(leftHandle(), 'Home');
  await waitFor(
    () =>
      leftHandle()?.getAttribute('aria-valuenow') === '276' && savedSidePrefs()?.left === undefined,
    'Home to reset the left column',
  );
  check(
    'Home resets one side column without touching the other',
    leftHandle()?.getAttribute('aria-valuenow') === '276' &&
      rightHandle()?.getAttribute('aria-valuenow') === '304' &&
      JSON.stringify(savedSidePrefs()) === JSON.stringify({ right: 304 }),
    JSON.stringify(savedSidePrefs()),
  );
  await act(async () => {
    rightHandle().dispatchEvent(new window.MouseEvent('dblclick', { bubbles: true }));
  });
  await waitFor(
    () => rightHandle()?.getAttribute('aria-valuenow') === '292' && savedSidePrefs() === null,
    'double-click to reset the right column',
  );
  check(
    'double-click resets the right column and clears the saved width',
    rightHandle()?.getAttribute('aria-valuenow') === '292' && savedSidePrefs() === null,
    JSON.stringify(savedSidePrefs()),
  );

  await beginDrag(leftHandle(), 100);
  check(
    'dragging a side handle marks the page as resizing',
    document.body.classList.contains('is-resizing-side') &&
      leftHandle().classList.contains('is-dragging'),
    document.body.className,
  );
  await moveDrag(180);
  await waitFor(
    () => leftHandle()?.getAttribute('aria-valuenow') === '356',
    'the left column to follow the pointer',
  );
  await endDrag(180);
  check(
    'dragging the left handle widens and saves the left column',
    leftHandle()?.getAttribute('aria-valuenow') === '356' &&
      shell()?.style.getPropertyValue('--sidebar-width').trim() === '356px' &&
      JSON.stringify(savedSidePrefs()) === JSON.stringify({ left: 356 }) &&
      !document.body.classList.contains('is-resizing-side') &&
      !leftHandle().classList.contains('is-dragging'),
    JSON.stringify({ prefs: savedSidePrefs(), body: document.body.className }),
  );
  await beginDrag(rightHandle(), 500);
  await moveDrag(440);
  await waitFor(
    () => rightHandle()?.getAttribute('aria-valuenow') === '352',
    'the right column to follow the pointer',
  );
  await endDrag(440);
  check(
    'dragging the right handle left widens the right column',
    rightHandle()?.getAttribute('aria-valuenow') === '352' &&
      shell()?.style.getPropertyValue('--rail-width').trim() === '352px' &&
      toastStack()?.style.getPropertyValue('--rail-width').trim() === '352px' &&
      JSON.stringify(savedSidePrefs()) === JSON.stringify({ left: 356, right: 352 }),
    JSON.stringify(savedSidePrefs()),
  );

  await beginDrag(leftHandle(), 300);
  await moveDrag(2000);
  await waitFor(
    () => leftHandle()?.getAttribute('aria-valuenow') === String(LEFT_COLUMN_WIDTH.max),
    'the left column to stop at its maximum',
  );
  await moveDrag(-2000);
  await waitFor(
    () => leftHandle()?.getAttribute('aria-valuenow') === String(LEFT_COLUMN_WIDTH.min),
    'the left column to stop at its minimum',
  );
  await endDrag(-2000);
  check(
    'left column dragging stops at its limits',
    leftHandle()?.getAttribute('aria-valuenow') === String(LEFT_COLUMN_WIDTH.min) &&
      savedSidePrefs()?.left === LEFT_COLUMN_WIDTH.min,
    JSON.stringify(savedSidePrefs()),
  );
  await sendKey(leftHandle(), 'Home');
  await waitFor(() => leftHandle()?.getAttribute('aria-valuenow') === '276', 'the left column to reset after clamping');

  await beginDrag(rightHandle(), 500);
  await moveDrag(-1000);
  await waitFor(
    () => rightHandle()?.getAttribute('aria-valuenow') === String(RIGHT_COLUMN_WIDTH.max),
    'the right column to stop at its maximum',
  );
  await moveDrag(2000);
  await waitFor(
    () => rightHandle()?.getAttribute('aria-valuenow') === String(RIGHT_COLUMN_WIDTH.min),
    'the right column to stop at its minimum',
  );
  await endDrag(2000);
  check(
    'right column dragging stops at its limits',
    rightHandle()?.getAttribute('aria-valuenow') === String(RIGHT_COLUMN_WIDTH.min) &&
      savedSidePrefs()?.right === RIGHT_COLUMN_WIDTH.min,
    JSON.stringify(savedSidePrefs()),
  );
  await sendKey(rightHandle(), 'Home');
  await waitFor(
    () => rightHandle()?.getAttribute('aria-valuenow') === '292' && savedSidePrefs() === null,
    'the right column to reset after clamping',
  );

  await setView(1024, 768);
  await waitFor(
    () =>
      leftHandle()?.getAttribute('aria-valuenow') === '252' &&
      rightHandle()?.getAttribute('aria-valuenow') === '256' &&
      leftHandle()?.getAttribute('aria-valuemax') === '318',
    'the compact layout defaults',
  );
  await beginDrag(leftHandle(), 300);
  await moveDrag(2000);
  await waitFor(
    () => leftHandle()?.getAttribute('aria-valuenow') === '318',
    'the left column to stop before the main list gets too narrow',
  );
  await endDrag(2000);
  check(
    'dragging stops before the main list gets too narrow',
    leftHandle()?.getAttribute('aria-valuenow') === '318' &&
      leftHandle()?.getAttribute('aria-valuemax') === '318' &&
      rightHandle()?.getAttribute('aria-valuenow') === '256' &&
      JSON.stringify(savedSidePrefs()) === JSON.stringify({ left: 318 }),
    JSON.stringify({ left: leftHandle()?.getAttribute('aria-valuenow'), prefs: savedSidePrefs() }),
  );
  await sendKey(leftHandle(), 'Home');
  await waitFor(
    () => leftHandle()?.getAttribute('aria-valuenow') === '252' && savedSidePrefs() === null,
    'the compact left column to reset',
  );

  await setView(390, 844);
  await waitFor(
    () => !leftHandle() && !rightHandle(),
    'the side resize handles to hide on narrow screens',
  );
  check(
    'side resize handles are hidden when the layout stacks',
    !container.querySelector('.side-resizer') && Boolean(container.querySelector('.mobile-recommend')),
    JSON.stringify({ handles: container.querySelectorAll('.side-resizer').length }),
  );
  await setView(1024, 768);
  await waitFor(
    () =>
      leftHandle()?.getAttribute('aria-valuenow') === '252' &&
      rightHandle()?.getAttribute('aria-valuenow') === '256',
    'the side resize handles to return on a wide screen',
  );
  check(
    'side resize handles return with the desktop layout',
    Boolean(leftHandle()) && Boolean(rightHandle()),
    JSON.stringify({ handles: container.querySelectorAll('.side-resizer').length }),
  );

  // ---------- Watch: card layout, copy, End, Undo ----------
  const targetLogin = 'kettlenerd';
  const target = streamers.find((streamer) => streamer.login === targetLogin);
  const expectedAverageInfo = formatAverageStream(target.avgSeconds, target.avgSamples ?? 0);
  const expectedStartInfo = formatUsualStart(target.avgStartMinute, target.avgStartSamples ?? 0);
  const expectedAverage = expectedAverageInfo.label;
  const expectedStart = expectedStartInfo.label;
  const expectedStatement = `currently hanging out at https://twitch.tv/${targetLogin}`;
  const targetEndPrediction = predictStreamEnd(target, now);
  const expectedCellTitle = [expectedAverageInfo.title, expectedStartInfo.title, targetEndPrediction?.title]
    .filter(Boolean)
    .map((part) => (part.endsWith('.') ? part : `${part}.`))
    .join(' ');

  const targetRow = container.querySelector(`.streamer-row[data-login="${targetLogin}"]`);
  check(
    'the watchlist flags a live friend likely to end soon',
    Boolean(targetEndPrediction) &&
      normalizedText(targetRow?.querySelector('.end-soon-hint')) === targetEndPrediction.shortLabel &&
      targetRow?.querySelector('.avg-cell')?.getAttribute('title') === expectedCellTitle &&
      !container.querySelector('.streamer-row[data-login="lunarae"] .end-soon-hint'),
    JSON.stringify({
      hint: normalizedText(targetRow?.querySelector('.end-soon-hint')),
      cellTitle: targetRow?.querySelector('.avg-cell')?.getAttribute('title'),
      expectedCellTitle,
      expected: targetEndPrediction,
      lunaHint: normalizedText(container.querySelector('.streamer-row[data-login="lunarae"] .end-soon-hint')),
    }),
  );
  const recommendationRow = (name) =>
    [...container.querySelectorAll('.rail-rec-row')].find(
      (row) => normalizedText(row.querySelector('.rail-row-text strong')) === name,
    );
  const mossyTarget = streamers.find((streamer) => streamer.login === 'mossy_mic');
  const mossyEndPrediction = predictStreamEnd(mossyTarget, now);
  const kettleRecommendation = recommendationRow('Kettle Nerd');
  const mossyRecommendation = recommendationRow('Mossy Mic');
  const novaRecommendation = recommendationRow('Nova Craft');
  check(
    'Recommended picks show a likely end time only when a stream is near its average',
    Boolean(targetEndPrediction) &&
      Boolean(mossyEndPrediction) &&
      normalizedText(kettleRecommendation?.querySelector('.rail-end-soon')) === targetEndPrediction.label &&
      normalizedText(mossyRecommendation?.querySelector('.rail-end-soon')) === mossyEndPrediction.label &&
      (kettleRecommendation?.querySelector('.rail-rec-main')?.getAttribute('aria-label') ?? '').includes(
        targetEndPrediction.label.toLowerCase(),
      ) &&
      Boolean(novaRecommendation) &&
      !novaRecommendation?.querySelector('.rail-end-soon'),
    JSON.stringify({
      kettle: normalizedText(kettleRecommendation?.querySelector('.rail-end-soon')),
      mossy: normalizedText(mossyRecommendation?.querySelector('.rail-end-soon')),
      nova: normalizedText(novaRecommendation?.querySelector('.rail-end-soon')),
      expected: targetEndPrediction,
    }),
  );
  const watchButton = targetRow?.querySelector('.btn-watch');
  check('the watchlist row has a Watch button', Boolean(watchButton), normalizedText(targetRow));
  await act(async () => {
    watchButton?.click();
  });
  await waitFor(() => Boolean(container.querySelector('.hangout-card')), 'the Current Hangout card');

  const card = container.querySelector('.hangout-card');
  check(
    'the sidebar no longer shows the old Watch tip',
    container.querySelector('.sidebar-tip') === null &&
      !normalizedText(container).includes('Pressing Watch again marks a fresh visit.'),
    normalizedText(container.querySelector('.sidebar')),
  );
  const timerBlock = card?.querySelector('.hangout-timer-block');
  const statRows = [...(timerBlock?.children ?? [])].filter((child) => child.classList.contains('hangout-avg'));
  const averageRow = statRows.find(
    (row) => !row.classList.contains('hangout-start') && !row.classList.contains('hangout-end-soon'),
  );
  const startRow = statRows.find((row) => row.classList.contains('hangout-start'));
  const endRow = statRows.find((row) => row.classList.contains('hangout-end-soon'));
  const startLabel = normalizedText(startRow?.querySelector('.hangout-avg-label'));
  const startValue = normalizedText(startRow?.querySelector('.hangout-start-value'));
  const averageLabel = normalizedText(averageRow?.querySelector('.hangout-avg-label'));
  const averageValue = normalizedText(averageRow?.querySelector('.hangout-avg-value'));

  check(
    'Watch starts a hangout and copies the exact statement',
    normalizedText(card?.querySelector('.statement-box code')) === expectedStatement &&
      clipboardWrites.includes(expectedStatement) &&
      Boolean(card?.querySelector('.hangout-timer')),
    JSON.stringify({ statement: normalizedText(card?.querySelector('.statement-box code')), copies: clipboardWrites.length }),
  );
  check(
    'average stream, usual start, and likely end render as separate rows',
    statRows.length === 3 &&
      Boolean(averageRow) &&
      Boolean(startRow) &&
      Boolean(endRow) &&
      startRow?.parentElement === timerBlock &&
      endRow?.parentElement === timerBlock &&
      !averageRow?.querySelector('.hangout-start, .hangout-end-soon') &&
      !startRow?.querySelector('.hangout-end-soon') &&
      startRow?.previousElementSibling === averageRow &&
      endRow?.previousElementSibling === startRow,
    JSON.stringify({ rowCount: statRows.length, nested: Boolean(averageRow?.querySelector('.hangout-start, .hangout-end-soon')) }),
  );
  const expectedEndValue = targetEndPrediction?.valueLabel;
  check(
    'the likely end row shows the estimated time left',
    normalizedText(endRow?.querySelector('.hangout-avg-label')) === 'Likely end' &&
      normalizedText(endRow?.querySelector('.hangout-end-value')) === expectedEndValue &&
      (endRow?.getAttribute('title') ?? '').includes('average stream length'),
    JSON.stringify({
      label: normalizedText(endRow?.querySelector('.hangout-avg-label')),
      value: normalizedText(endRow?.querySelector('.hangout-end-value')),
      expectedEndValue,
      expectedPrediction: targetEndPrediction,
    }),
  );
  check(
    'the average stream row shows the saved average',
    averageLabel === 'Avg stream' && averageValue === expectedAverage,
    JSON.stringify({ averageLabel, averageValue, expectedAverage }),
  );
  check(
    'the usual start row shows the local start time',
    startLabel === 'Usual start' && startValue === expectedStart,
    JSON.stringify({ startLabel, startValue, expectedStart }),
  );

  const copyButton = card?.querySelector('.copy-btn');
  const writesBefore = clipboardWrites.length;
  await act(async () => {
    copyButton?.click();
  });
  await waitFor(() => normalizedText(copyButton) === 'Copied!', 'the copy button confirmation');
  check(
    'the Copy button copies the statement again',
    clipboardWrites.length === writesBefore + 1 && clipboardWrites.at(-1) === expectedStatement,
    JSON.stringify(clipboardWrites.slice(writesBefore)),
  );

  const endButton = [...(card?.querySelectorAll('.hangout-actions button') ?? [])].find((button) =>
    normalizedText(button).includes('End'),
  );
  await act(async () => {
    endButton?.click();
  });
  await waitFor(
    () => Boolean(container.querySelector('.hangout-empty')) && !container.querySelector('.hangout-card'),
    'the empty hangout state',
  );
  check(
    'End clears the Current Hangout card and offers Undo',
    normalizedText(container.querySelector('.hangout-empty')).includes('No hangout yet') &&
      hangout === null &&
      container.querySelector('.side-undo-btn')?.disabled === false &&
      normalizedText(container.querySelector('.side-undo-btn')).includes('Ended hangout'),
    normalizedText(container.querySelector('.side-undo-btn')),
  );

  check(
    'the sidebar notes that undo steps do not save across app exits',
    normalizedText(container.querySelector('.side-undo-note')) ===
      'Undo steps are not saved. They reset when you quit Hanging Out.',
    normalizedText(container.querySelector('.side-undo-note')),
  );

  await act(async () => {
    container.querySelector('.side-undo-btn')?.click();
  });
  await waitFor(() => Boolean(container.querySelector('.hangout-card')), 'the restored Current Hangout card');
  check(
    'Undo restores the Current Hangout card',
    normalizedText(container.querySelector('.hangout-card .hangout-person-text strong')) === target.displayName &&
      hangout?.login === targetLogin,
    JSON.stringify({ cardName: normalizedText(container.querySelector('.hangout-card .hangout-person-text strong')), hangout }),
  );

  // ---------- Combined Streamer + status column and nicknames ----------
  const headerLabels = [...container.querySelectorAll('.table-header .th')].map((node) => normalizedText(node));
  const rowFor = (login) => container.querySelector(`.streamer-row[data-login="${login}"]`);
  const targetCells = rowFor(targetLogin)?.querySelectorAll('[role="cell"]') ?? [];
  check(
    'Streamer and status use one combined watchlist column',
    headerLabels.length === 6 &&
      headerLabels[0] === 'Streamer & status' &&
      headerLabels[3] === 'Last hangout' &&
      headerLabels[4] === 'Last lurk' &&
      !headerLabels.some((label) => /^status$/i.test(label)) &&
      targetCells.length === 6 &&
      Boolean(targetCells[0]?.querySelector('.status-live-dot')) &&
      Boolean(targetCells[0]?.querySelector('.status-detail')) &&
      !container.querySelector('.status-cell, .th-status'),
    JSON.stringify({ headerLabels, cellCount: targetCells.length }),
  );
  const targetCell = rowFor(targetLogin)?.querySelector('.streamer-cell');
  const expectedViewerText = `${formatCount(target.viewerCount)} watching`;
  check(
    'the streaming category sits on its own line below the viewer count',
    normalizedText(targetCell?.querySelector('.status-detail')) === expectedViewerText &&
      normalizedText(targetCell?.querySelector('.streamer-category')) === target.gameName &&
      targetCell?.querySelector('.streamer-status')?.nextElementSibling === targetCell?.querySelector('.streamer-category') &&
      targetCell?.querySelector('.status-live-dot')?.nextElementSibling === targetCell?.querySelector('.status-detail'),
    JSON.stringify({
      detail: normalizedText(targetCell?.querySelector('.status-detail')),
      category: normalizedText(targetCell?.querySelector('.streamer-category')),
      expectedViewerText,
    }),
  );
  const liveStatusDot = targetCell?.querySelector('.status-live-dot');
  const hangoutLiveDot = container.querySelector('.hangout-card .hangout-live-dot');
  check(
    'live streamers show a red dot instead of a Live text badge',
    liveStatusDot?.getAttribute('aria-label') === 'Live' &&
      liveStatusDot?.getAttribute('title') === 'Live now' &&
      !targetCell?.querySelector('.status-pill.is-live') &&
      !normalizedText(targetCell?.querySelector('.streamer-status')).includes('Live') &&
      hangoutLiveDot?.getAttribute('aria-label') === 'Live' &&
      !container.querySelector('.hangout-card .mini-status.is-live') &&
      !normalizedText(container.querySelector('.hangout-card .hangout-person')).includes('Live'),
    JSON.stringify({
      watchlistStatus: normalizedText(targetCell?.querySelector('.streamer-status')),
      hangoutPerson: normalizedText(container.querySelector('.hangout-card .hangout-person')),
      liveStatusDot: liveStatusDot?.outerHTML,
      hangoutLiveDot: hangoutLiveDot?.outerHTML,
    }),
  );
  const offlineCell = container.querySelector('.streamer-row.is-offline .streamer-cell');
  check(
    'offline rows keep the offline label without a category line',
    Boolean(offlineCell) &&
      !offlineCell.querySelector('.streamer-category') &&
      normalizedText(offlineCell.querySelector('.status-pill')) === 'Offline' &&
      normalizedText(offlineCell.querySelector('.status-detail')) === 'Not streaming',
    normalizedText(offlineCell),
  );

  await act(async () => {
    rowFor(targetLogin)?.querySelector('.nickname-trigger')?.click();
  });
  await waitFor(() => Boolean(rowFor(targetLogin)?.querySelector('.nickname-input')), 'the inline nickname field');
  const nicknameInput = rowFor(targetLogin)?.querySelector('.nickname-input');
  check(
    'clicking the name above @name opens an inline nickname field',
    Boolean(nicknameInput) &&
      nicknameInput.placeholder === target.displayName &&
      nicknameInput.value === '' &&
      normalizedText(rowFor(targetLogin)?.querySelector('.streamer-login')) === `@${targetLogin}` &&
      document.activeElement === nicknameInput,
    JSON.stringify({ placeholder: nicknameInput?.placeholder, value: nicknameInput?.value, focused: document.activeElement === nicknameInput }),
  );

  const setInputValue = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  const typeNickname = async (value) => {
    const input = rowFor(targetLogin)?.querySelector('.nickname-input');
    await act(async () => {
      setInputValue.call(input, value);
      input.dispatchEvent(new window.Event('input', { bubbles: true }));
    });
  };
  const saveNickname = async () => {
    await act(async () => {
      rowFor(targetLogin)?.querySelector('.nickname-action.is-save')?.click();
    });
  };
  await typeNickname('Kettle Bear');
  await saveNickname();
  await waitFor(
    () => normalizedText(rowFor(targetLogin)?.querySelector('.streamer-name')) === 'Kettle Bear' && !rowFor(targetLogin)?.querySelector('.nickname-input'),
    'the saved nickname in the watchlist',
  );
  check(
    'saving a nickname updates the list, hangout card, side panel and undo action',
    normalizedText(rowFor(targetLogin)?.querySelector('.streamer-name')) === 'Kettle Bear' &&
      normalizedText(rowFor(targetLogin)?.querySelector('.streamer-login')) === `@${targetLogin}` &&
      normalizedText(container.querySelector('.hangout-card .hangout-person-text strong')) === 'Kettle Bear' &&
      normalizedText(container.querySelector('.rail-row.is-current strong')) === 'Kettle Bear' &&
      normalizedText(container.querySelector('.side-undo-btn')).includes('Changed nickname for Kettle Nerd') &&
      nicknameRequests.length === 1 &&
      nicknameRequests[0].login === targetLogin &&
      nicknameRequests[0].nickname === 'Kettle Bear' &&
      streamers.find((streamer) => streamer.login === targetLogin)?.nickname === 'Kettle Bear' &&
      streamers.find((streamer) => streamer.login === targetLogin)?.displayName === target.displayName,
    JSON.stringify({
      name: normalizedText(rowFor(targetLogin)?.querySelector('.streamer-name')),
      cardName: normalizedText(container.querySelector('.hangout-card .hangout-person-text strong')),
      requests: nicknameRequests,
    }),
  );

  await act(async () => {
    container.querySelector('.side-undo-btn')?.click();
  });
  await waitFor(
    () => normalizedText(rowFor(targetLogin)?.querySelector('.streamer-name')) === target.displayName,
    'Undo to restore the Twitch name',
  );
  check(
    'Undo restores the Twitch name after a nickname change and keeps the earlier step ready',
    normalizedText(rowFor(targetLogin)?.querySelector('.streamer-name')) === target.displayName &&
      normalizedText(container.querySelector('.hangout-card .hangout-person-text strong')) === target.displayName &&
      container.querySelector('.side-undo-btn')?.disabled === false &&
      normalizedText(container.querySelector('.side-undo-btn')).includes('Watched Kettle Nerd'),
    JSON.stringify({
      name: normalizedText(rowFor(targetLogin)?.querySelector('.streamer-name')),
      undoButton: normalizedText(container.querySelector('.side-undo-btn')),
      disabled: container.querySelector('.side-undo-btn')?.disabled,
    }),
  );

  await act(async () => {
    rowFor(targetLogin)?.querySelector('.nickname-trigger')?.click();
  });
  await waitFor(() => Boolean(rowFor(targetLogin)?.querySelector('.nickname-input')), 'the nickname field for Escape');
  await typeNickname('Not Saved');
  await act(async () => {
    const cancel = rowFor(targetLogin)?.querySelector('.nickname-action[aria-label="Cancel nickname edit"]');
    cancel?.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  await waitFor(() => !rowFor(targetLogin)?.querySelector('.nickname-input'), 'the cancelled nickname field');
  check(
    'Escape cancels a nickname edit without saving',
    normalizedText(rowFor(targetLogin)?.querySelector('.streamer-name')) === target.displayName &&
      nicknameRequests.length === 1,
    JSON.stringify({ name: normalizedText(rowFor(targetLogin)?.querySelector('.streamer-name')), requests: nicknameRequests.length }),
  );

  await act(async () => {
    rowFor(targetLogin)?.querySelector('.nickname-trigger')?.click();
  });
  await waitFor(() => Boolean(rowFor(targetLogin)?.querySelector('.nickname-input')), 'the nickname field to clear');
  await typeNickname('Kettle Bear');
  await saveNickname();
  await waitFor(
    () => normalizedText(rowFor(targetLogin)?.querySelector('.streamer-name')) === 'Kettle Bear',
    'the second nickname save',
  );
  await act(async () => {
    rowFor(targetLogin)?.querySelector('.nickname-trigger')?.click();
  });
  await waitFor(() => Boolean(rowFor(targetLogin)?.querySelector('.nickname-input')), 'the nickname field for clearing');
  const savedInput = rowFor(targetLogin)?.querySelector('.nickname-input');
  check('the nickname editor starts with the saved nickname', savedInput?.value === 'Kettle Bear', String(savedInput?.value));
  await typeNickname('');
  await saveNickname();
  await waitFor(
    () =>
      normalizedText(rowFor(targetLogin)?.querySelector('.streamer-name')) === target.displayName &&
      !rowFor(targetLogin)?.querySelector('.nickname-input'),
    'the cleared nickname',
  );
  check(
    'saving an empty nickname returns to the Twitch name',
    normalizedText(rowFor(targetLogin)?.querySelector('.streamer-name')) === target.displayName &&
      streamers.find((streamer) => streamer.login === targetLogin)?.nickname === null &&
      nicknameRequests.at(-1)?.nickname === '',
    JSON.stringify({ name: normalizedText(rowFor(targetLogin)?.querySelector('.streamer-name')), lastRequest: nicknameRequests.at(-1) }),
  );

  // ---------- Settings: Check for updates outcomes ----------
  const openSettings = async () => {
    await act(async () => {
      container.querySelector('button[aria-label="Settings"]')?.click();
    });
    await waitFor(() => Boolean(container.querySelector('.modal')), 'the Settings dialog');
  };
  const closeSettings = async () => {
    await act(async () => {
      container.querySelector('.modal-close')?.click();
    });
    await waitFor(() => !container.querySelector('.modal'), 'the Settings dialog to close');
  };
  const checkUpdates = async (expectedText, message) => {
    const button = [...container.querySelectorAll('.modal button')].find(
      (candidate) => normalizedText(candidate) === 'Check for updates',
    );
    await act(async () => {
      button?.click();
    });
    await waitFor(
      () => normalizedText(container.querySelector('.update-status')).includes(expectedText),
      message,
    );
  };

  await openSettings();
  const settingsKeyRows = [...container.querySelectorAll('.modal .key-check-row')].map((row) => ({
    label: normalizedText(row.querySelector('.key-check-label')),
    value: normalizedText(row.querySelector('.key-check-value')),
  }));
  check(
    'the Settings dialog shows the Twitch key check at the top',
    container.querySelector('.settings-form')?.firstElementChild?.classList.contains('key-check') &&
      normalizedText(container.querySelector('.modal .key-check')).includes('Twitch key check') &&
      settingsKeyRows.some((row) => row.label === 'TWITCH_CLIENT_ID' && row.value === 'Missing') &&
      settingsKeyRows.some((row) => row.label === 'TWITCH_CLIENT_SECRET' && row.value === 'Missing'),
    JSON.stringify({ firstClass: container.querySelector('.settings-form')?.firstElementChild?.className, rows: settingsKeyRows }),
  );
  const settingsNav = () => container.querySelector('.modal .settings-nav');
  const settingsNavItems = () => [...(settingsNav()?.querySelectorAll('.settings-nav-item') ?? [])];
  const settingsNavItem = (label) => settingsNavItems().find((button) => normalizedText(button) === label);
  const jumpTargets = [
    ['Import', 'settings-import'],
    ['Backup', 'settings-backup'],
    ['Key check', 'settings-keys'],
    ['Updates', 'settings-updates'],
  ];
  check(
    'Settings has a section menu for the top and lower sections',
    settingsNav()?.getAttribute('aria-label') === 'Settings sections' &&
      settingsNavItems().map(normalizedText).join('|') ===
        'Key check|Import|Appearance|Profile|Alerts|Recommended|Recap|Backup|Recovery|Updates|Demo tools' &&
      settingsNavItem('Key check')?.getAttribute('aria-current') === 'true' &&
      jumpTargets.every(([, id]) => Boolean(container.querySelector(`#${id}`))) &&
      container.querySelector('.settings-form')?.firstElementChild?.id === 'settings-keys',
    JSON.stringify({ labels: settingsNavItems().map(normalizedText), ids: jumpTargets.map(([, id]) => id) }),
  );
  const settingsScroller = container.querySelector('.modal .modal-body');
  const jumpResults = [];
  for (const [label, id] of jumpTargets) {
    const target = container.querySelector(`#${id}`);
    const scrollCalls = [];
    settingsScroller.scrollTo = (options) => {
      scrollCalls.push(options);
    };
    await act(async () => {
      settingsNavItem(label)?.click();
    });
    jumpResults.push({
      label,
      scrolled: scrollCalls.length,
      top: scrollCalls[0]?.top,
      behavior: scrollCalls[0]?.behavior,
      focused: document.activeElement === target,
      current: settingsNavItem(label)?.getAttribute('aria-current'),
    });
  }
  check(
    'Settings section buttons jump to sections and move focus',
    jumpResults.length === 4 &&
      jumpResults.every(
        (item) =>
          item.scrolled === 1 &&
          Number.isFinite(item.top) &&
          item.top >= 0 &&
          (item.behavior === 'smooth' || item.behavior === 'auto') &&
          item.focused &&
          item.current === 'true',
      ) &&
      settingsNavItem('Updates')?.getAttribute('aria-current') === 'true' &&
      settingsNavItem('Key check')?.getAttribute('aria-current') === null,
    JSON.stringify(jumpResults),
  );
  const settingsImportButton = () =>
    [...container.querySelectorAll('.settings-form .settings-import button')].find(
      (button) => normalizedText(button) === 'Import follows',
    );
  check(
    'the sidebar has no Import button and Settings holds Import follows',
    ![...container.querySelectorAll('.sidebar button')].some((button) => normalizedText(button) === 'Import') &&
      Boolean(settingsImportButton()) &&
      normalizedText(container.querySelector('.settings-import .settings-heading')) === 'Import',
    JSON.stringify({
      sidebarButtons: [...container.querySelectorAll('.sidebar button')].map((button) => normalizedText(button)),
      settingsImport: normalizedText(container.querySelector('.settings-import')),
    }),
  );
  await act(async () => {
    settingsImportButton()?.click();
  });
  await waitFor(
    () =>
      !container.querySelector('#settings-form') &&
      normalizedText(container.querySelector('.modal-head h2')) === 'Import your Twitch follows',
    'the Import dialog to open from Settings',
  );
  check(
    'Import follows in Settings closes Settings and opens the Import dialog',
    normalizedText(container.querySelector('.modal-head h2')) === 'Import your Twitch follows' &&
      Boolean(container.querySelector('.import-option')) &&
      !container.querySelector('#settings-form'),
    normalizedText(container.querySelector('.modal-head')),
  );
  const importBackButton = () =>
    [...container.querySelectorAll('.modal button')].find(
      (button) => normalizedText(button) === 'Back to Settings',
    );
  check(
    'the Import dialog shows a clear Back to Settings button',
    Boolean(importBackButton()) &&
      importBackButton()?.classList.contains('modal-back-btn') &&
      Boolean(importBackButton()?.closest('.modal-nav')),
    JSON.stringify({ button: normalizedText(importBackButton()), nav: Boolean(importBackButton()?.closest('.modal-nav')) }),
  );
  await act(async () => {
    importBackButton()?.click();
  });
  await waitFor(
    () =>
      Boolean(container.querySelector('#settings-form')) &&
      !container.querySelector('.modal .import-option') &&
      normalizedText(container.querySelector('.modal-head h2')) === 'Your corner',
    'the Settings dialog to reopen from Import',
  );
  check(
    'Back to Settings returns to the Import section in Settings',
    normalizedText(container.querySelector('.modal-head h2')) === 'Your corner' &&
      Boolean(container.querySelector('#settings-import')) &&
      settingsNavItem('Import')?.getAttribute('aria-current') === 'true' &&
      !container.querySelector('.import-option'),
    JSON.stringify({
      title: normalizedText(container.querySelector('.modal-head h2')),
      current: settingsNavItem('Import')?.getAttribute('aria-current'),
      hasImportSection: Boolean(container.querySelector('#settings-import')),
    }),
  );
  await act(async () => {
    settingsImportButton()?.click();
  });
  await waitFor(
    () => normalizedText(container.querySelector('.modal-head h2')) === 'Import your Twitch follows',
    'the Import dialog to open again from Settings',
  );
  await act(async () => {
    container.querySelector('.modal-close')?.click();
  });
  await waitFor(() => !container.querySelector('.modal'), 'the Import dialog to close');
  await openSettings();
  await checkUpdates('Version 1.2.0 is ready. You have 1.0.0.', 'the update-available message');
  const updateLink = container.querySelector('.update-ready a');
  check(
    'Check for updates shows the new version, notes and download link',
    normalizedText(container.querySelector('.update-status')) === 'Version 1.2.0 is ready. You have 1.0.0.' &&
      updateLink?.getAttribute('href') === updateResponse.url &&
      normalizedText(updateLink).includes('Download update') &&
      normalizedText(container.querySelector('.update-notes')) === updateResponse.notes,
    JSON.stringify({
      status: normalizedText(container.querySelector('.update-status')),
      href: updateLink?.getAttribute('href'),
      notes: normalizedText(container.querySelector('.update-notes')),
    }),
  );
  await closeSettings();

  updateResponse = {
    configured: true,
    currentVersion: '1.0.0',
    latestVersion: '1.0.0',
    url: updateResponse.url,
    updateAvailable: false,
  };
  await openSettings();
  await checkUpdates('You are up to date. Version 1.0.0.', 'the up-to-date message');
  check(
    'Check for updates hides the download link when the app is current',
    normalizedText(container.querySelector('.update-status')) === 'You are up to date. Version 1.0.0.' &&
      !container.querySelector('.update-ready'),
    normalizedText(container.querySelector('.update-status')),
  );
  await closeSettings();

  updateResponse = {
    configured: true,
    currentVersion: '1.0.0',
    updateAvailable: false,
    error: 'Could not check for updates right now.',
  };
  await openSettings();
  await checkUpdates('Could not check for updates right now.', 'the update error message');
  check(
    'Check for updates shows the feed error without a download link',
    normalizedText(container.querySelector('.update-status')) === 'Could not check for updates right now.' &&
      !container.querySelector('.update-ready'),
    normalizedText(container.querySelector('.update-status')),
  );
  await closeSettings();

  // ---------- Settings: color themes ----------
  const themeChoices = () => [...container.querySelectorAll('.theme-choices [role="radio"]')];
  const selectTheme = async (id) => {
    const label = THEME_OPTIONS.find((option) => option.id === id)?.label;
    const button = themeChoices().find((candidate) => candidate.getAttribute('aria-label')?.startsWith(`${label}:`));
    await act(async () => {
      button?.click();
    });
  };
  const clickSettingsButton = async (label) => {
    const button = [...container.querySelectorAll('.modal-foot button')].find(
      (candidate) => normalizedText(candidate) === label,
    );
    await act(async () => {
      button?.click();
    });
  };

  // ---------- Settings: fun profile pictures ----------
  check(
    'the avatar catalog keeps eight initial colors and adds eight named character pals',
    AVATAR_SEED_COUNT === 16 &&
      AVATAR_OPTIONS.length === 16 &&
      AVATAR_OPTIONS.slice(0, 8).every((option, index) => option.seed === index && option.kind === 'initials') &&
      AVATAR_OPTIONS.slice(8).every((option, index) => option.seed === index + 8 && option.kind === 'character') &&
      AVATAR_OPTIONS.slice(8).map((option) => option.label).join('|') ===
        'Cozy Cat|Happy Frog|Sleepy Ghost|Star Buddy|Mushroom Pal|Tiny Robot|Space Alien|Moon Bunny' &&
      new Set(AVATAR_OPTIONS.map((option) => option.label)).size === 16 &&
      new Set(AVATAR_OPTIONS.map((option) => makeAvatar('Mia Chen', option.seed))).size === 16 &&
      makeAvatar('Mia Chen', 8) === makeAvatar('Mia Chen', AVATAR_SEED_COUNT + 8) &&
      makeAvatar('Mia Chen', -8) === makeAvatar('Mia Chen', 8) &&
      makeAvatar('Mia Chen', 8) === makeAvatar('Alex Rivera', 8) &&
      makeAvatar('Mia Chen', 3) !== makeAvatar('Alex Rivera', 3) &&
      AVATAR_OPTIONS.every((option) => makeAvatar('Mia Chen', option.seed).startsWith('data:image/svg+xml;base64,')),
    JSON.stringify({ count: AVATAR_SEED_COUNT, labels: AVATAR_OPTIONS.map((option) => option.label) }),
  );
  await openSettings();
  const avatarChoices = () => [...container.querySelectorAll('.modal .avatar-picker .avatar-choice')];
  const avatarCaption = () => normalizedText(container.querySelector('.modal .avatar-picker-caption'));
  const selectedAvatarChoice = () => avatarChoices().find((button) => button.getAttribute('aria-checked') === 'true');
  check(
    'Settings shows all 16 profile picture choices with accessible names and the saved selection',
    avatarChoices().length === 16 &&
      avatarChoices().every((button) => button.getAttribute('role') === 'radio') &&
      avatarChoices().map((button) => button.getAttribute('aria-label')).join('|') ===
        AVATAR_OPTIONS.map((option) => `Profile picture: ${option.label}`).join('|') &&
      avatarChoices().map((button) => button.getAttribute('title')).join('|') ===
        AVATAR_OPTIONS.map((option) => option.label).join('|') &&
      avatarChoices().filter((button) => button.getAttribute('aria-checked') === 'true').length === 1 &&
      selectedAvatarChoice()?.getAttribute('aria-label') === 'Profile picture: Orchid initials' &&
      avatarCaption() === 'Orchid initials' &&
      avatarChoices().every(
        (button) => button.getAttribute('tabindex') === (button.getAttribute('aria-checked') === 'true' ? '0' : '-1'),
      ) &&
      container.querySelector('.modal .avatar-picker')?.getAttribute('role') === 'radiogroup' &&
      container.querySelector('.modal .avatar-picker')?.getAttribute('aria-label') === 'Profile picture choices' &&
      avatarChoices()[8]?.querySelector('img')?.getAttribute('src') === makeAvatar('Mia Chen', 8) &&
      container.querySelector('.profile-preview .avatar-72')?.getAttribute('src') === makeAvatar('Mia Chen', 4),
    JSON.stringify({
      count: avatarChoices().length,
      selected: selectedAvatarChoice()?.getAttribute('aria-label'),
      caption: avatarCaption(),
      labels: avatarChoices().map((button) => button.getAttribute('aria-label')),
    }),
  );
  await act(async () => {
    selectedAvatarChoice()?.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  });
  await waitFor(() => avatarCaption() === 'Sky initials', 'the Sky initials avatar selection');
  check(
    'arrow keys move through avatar choices with roving focus and preview the next picture',
    selectedAvatarChoice()?.getAttribute('aria-label') === 'Profile picture: Sky initials' &&
      avatarChoices().filter((button) => button.getAttribute('aria-checked') === 'true').length === 1 &&
      avatarChoices().every(
        (button) => button.getAttribute('tabindex') === (button.getAttribute('aria-checked') === 'true' ? '0' : '-1'),
      ) &&
      document.activeElement === avatarChoices()[5] &&
      avatarCaption() === 'Sky initials' &&
      container.querySelector('.profile-preview .avatar-72')?.getAttribute('src') === makeAvatar('Mia Chen', 5) &&
      user.avatarSeed === 4,
    JSON.stringify({
      selected: selectedAvatarChoice()?.getAttribute('aria-label'),
      caption: avatarCaption(),
      focused: document.activeElement?.getAttribute?.('aria-label'),
      saved: user.avatarSeed,
    }),
  );
  await act(async () => {
    selectedAvatarChoice()?.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'End', bubbles: true }));
  });
  await waitFor(() => avatarCaption() === 'Moon Bunny', 'the Moon Bunny avatar selection');
  await act(async () => {
    selectedAvatarChoice()?.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
  });
  await waitFor(() => avatarCaption() === 'Peach initials', 'the Peach initials avatar selection');
  check(
    'End and Home jump to the last and first avatar choices',
    selectedAvatarChoice()?.getAttribute('aria-label') === 'Profile picture: Peach initials' &&
      document.activeElement === avatarChoices()[0] &&
      avatarCaption() === 'Peach initials' &&
      container.querySelector('.profile-preview .avatar-72')?.getAttribute('src') === makeAvatar('Mia Chen', 0),
    JSON.stringify({
      selected: selectedAvatarChoice()?.getAttribute('aria-label'),
      focused: document.activeElement?.getAttribute?.('aria-label'),
      caption: avatarCaption(),
    }),
  );
  const cozyCatChoice = avatarChoices().find((button) => button.getAttribute('aria-label') === 'Profile picture: Cozy Cat');
  await act(async () => {
    cozyCatChoice?.click();
  });
  await waitFor(() => avatarCaption() === 'Cozy Cat', 'the Cozy Cat avatar selection');
  check(
    'picking a fun character updates the caption and preview before saving',
    avatarChoices().filter((button) => button.getAttribute('aria-checked') === 'true').length === 1 &&
      selectedAvatarChoice()?.getAttribute('aria-label') === 'Profile picture: Cozy Cat' &&
      avatarChoices()[4]?.getAttribute('aria-checked') === 'false' &&
      avatarCaption() === 'Cozy Cat' &&
      container.querySelector('.profile-preview .avatar-72')?.getAttribute('src') === makeAvatar('Mia Chen', 8) &&
      user.avatarSeed === 4,
    JSON.stringify({
      selected: selectedAvatarChoice()?.getAttribute('aria-label'),
      caption: avatarCaption(),
      preview: container.querySelector('.profile-preview .avatar-72')?.getAttribute('src'),
      saved: user.avatarSeed,
    }),
  );
  await clickSettingsButton('Save changes');
  await waitFor(() => !container.querySelector('.modal'), 'the Settings dialog to close after saving the avatar');
  await waitFor(() => user.avatarSeed === 8, 'the saved Cozy Cat avatar');
  check(
    'Save stores the fun profile picture and updates the account avatar',
    user.avatarSeed === 8 &&
      user.avatarUrl === makeAvatar('Mia Chen', 8) &&
      container.querySelector('.sidebar .avatar-44')?.getAttribute('src') === makeAvatar('Mia Chen', 8),
    JSON.stringify({
      seed: user.avatarSeed,
      avatarUrl: user.avatarUrl?.length,
      sidebar: container.querySelector('.sidebar .avatar-44')?.getAttribute('src')?.length,
    }),
  );

  const themeCss = fs.readFileSync(path.join(ROOT, 'src/styles.css'), 'utf8');
  const themeCssBlock = (id) =>
    themeCss.match(new RegExp(`(?:^|\\n)[^{}]*\\[data-theme='${id}'\\][^{}]*\\{([\\s\\S]*?)\\n\\}`))?.[1] ?? '';
  const paletteTokens = ['--bg', '--surface', '--surface-raised', '--accent', '--accent-soft', '--accent-tint', '--accent-chip', '--ink', '--border', '--sidebar-bg', '--primary-bg'];
  check(
    'theme values fall back to Lavender when missing or unknown and resolve System from the device setting',
    THEME_IDS.length === 6 &&
      PALETTE_THEME_IDS.length === 5 &&
      THEME_OPTIONS.length === 6 &&
      normalizeTheme(undefined) === 'lavender' &&
      normalizeTheme('neon') === 'lavender' &&
      normalizeTheme('midnight') === 'midnight' &&
      normalizeTheme('system') === 'system' &&
      resolveTheme('system', false) === SYSTEM_LIGHT_THEME &&
      resolveTheme('system', true) === SYSTEM_DARK_THEME &&
      resolveTheme('ocean', true) === 'ocean' &&
      THEME_OPTIONS[0].id === SYSTEM_THEME &&
      !('themeColor' in THEME_OPTIONS[0]) &&
      themeColor(SYSTEM_LIGHT_THEME) !== themeColor(SYSTEM_DARK_THEME),
    JSON.stringify({ ids: THEME_OPTIONS.map((option) => option.id), light: resolveTheme('system', false), dark: resolveTheme('system', true) }),
  );
  check(
    'every color palette defines its own complete CSS tokens for nested swatches',
    PALETTE_THEME_IDS.every((id) => paletteTokens.every((token) => themeCssBlock(id).includes(`${token}:`))),
    JSON.stringify(Object.fromEntries(PALETTE_THEME_IDS.map((id) => [id, themeCssBlock(id).length]))),
  );
  check(
    'each palette CSS page background matches the native desktop window background',
    PALETTE_THEME_IDS.every((id) => themeCssBlock(id).includes(`--bg: ${themeBackground(id)};`)),
    JSON.stringify(Object.fromEntries(PALETTE_THEME_IDS.map((id) => [id, themeBackground(id)]))),
  );
  const selectedThemeLabel = () =>
    themeChoices().find((button) => button.getAttribute('aria-checked') === 'true')?.getAttribute('aria-label')?.split(':')[0];
  const appearanceFootnote = () => normalizedText(container.querySelector('.settings-appearance .settings-footnote'));
  const swatchPanes = (button) => [...button.querySelectorAll('.theme-swatch-pane')].map((pane) => pane.getAttribute('data-theme'));
  const swatchMatchesLabel = (button) => {
    const label = button.getAttribute('aria-label')?.split(':')[0];
    const panes = swatchPanes(button);
    if (label === 'System') return panes.join('|') === `${SYSTEM_LIGHT_THEME}|${SYSTEM_DARK_THEME}`;
    return button.querySelector('.theme-swatch')?.getAttribute('data-theme') === label?.toLowerCase() && panes.join('|') === label?.toLowerCase();
  };
  await openSettings();
  check(
    'Settings offers six theme choices, marks the saved one and uses roving focus',
    themeChoices().length === 6 &&
      themeChoices().map((button) => button.getAttribute('aria-label')?.split(':')[0]).join('|') ===
        THEME_OPTIONS.map((option) => option.label).join('|') &&
      themeChoices().every((button, index) =>
        index === 0
          ? button.getAttribute('aria-label')?.startsWith('System:')
          : button.getAttribute('aria-label')?.split(':')[0]?.toLowerCase() === PALETTE_THEME_IDS[index - 1],
      ) &&
      themeChoices().filter((button) => button.getAttribute('aria-checked') === 'true').length === 1 &&
      selectedThemeLabel() === 'Lavender' &&
      themeChoices().every((button) => button.getAttribute('tabindex') === (button.getAttribute('aria-checked') === 'true' ? '0' : '-1')) &&
      themeChoices().every(swatchMatchesLabel),
    JSON.stringify(themeChoices().map((button) => ({ label: button.getAttribute('aria-label'), checked: button.getAttribute('aria-checked'), tabindex: button.getAttribute('tabindex'), panes: swatchPanes(button) }))),
  );
  await act(async () => {
    themeChoices()
      .find((button) => button.getAttribute('aria-checked') === 'true')
      ?.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  });
  await waitFor(() => document.documentElement.dataset.theme === 'sage', 'the Sage theme preview');
  check(
    'arrow keys preview the next theme without writing the unsaved preview to the cache',
    selectedThemeLabel() === 'Sage' &&
      document.documentElement.dataset.theme === 'sage' &&
      window.localStorage.getItem(THEME_CACHE_KEY) === 'lavender' &&
      themeMeta.getAttribute('content') === themeColor('sage') &&
      user.theme === 'lavender',
    JSON.stringify({ selected: selectedThemeLabel(), theme: document.documentElement.dataset.theme, cached: window.localStorage.getItem(THEME_CACHE_KEY), meta: themeMeta.getAttribute('content'), saved: user.theme }),
  );
  await clickSettingsButton('Cancel');
  await waitFor(() => !container.querySelector('.modal'), 'the Settings dialog to close after Cancel');
  check(
    'Cancel restores the saved theme after a preview',
    document.documentElement.dataset.theme === 'lavender' &&
      window.localStorage.getItem(THEME_CACHE_KEY) === 'lavender' &&
      themeMeta.getAttribute('content') === themeColor('lavender') &&
      user.theme === 'lavender',
    JSON.stringify({ theme: document.documentElement.dataset.theme, cached: window.localStorage.getItem(THEME_CACHE_KEY), saved: user.theme }),
  );
  await openSettings();
  await selectTheme('ocean');
  await waitFor(
    () => themeChoices().find((button) => button.getAttribute('aria-checked') === 'true')?.getAttribute('aria-label')?.startsWith('Ocean:'),
    'the Ocean theme selection',
  );
  await clickSettingsButton('Save changes');
  await waitFor(() => !container.querySelector('.modal'), 'the Settings dialog to close after Save');
  await waitFor(() => document.documentElement.dataset.theme === 'ocean', 'the saved Ocean theme');
  check(
    'Save keeps the chosen theme on the account and clears the preview',
    user.theme === 'ocean' &&
      document.documentElement.dataset.theme === 'ocean' &&
      window.localStorage.getItem(THEME_CACHE_KEY) === 'ocean' &&
      themeMeta.getAttribute('content') === themeColor('ocean'),
    JSON.stringify({ saved: user.theme, theme: document.documentElement.dataset.theme, cached: window.localStorage.getItem(THEME_CACHE_KEY), meta: themeMeta.getAttribute('content') }),
  );

  // ---------- Saved side column widths survive a fresh app render ----------
  await setView(1440, 900);
  await waitFor(() => leftHandle()?.getAttribute('aria-valuenow') === '276', 'desktop defaults before reload');
  await sendKey(leftHandle(), 'ArrowRight');
  await waitFor(() => leftHandle()?.getAttribute('aria-valuenow') === '288', 'a saved width before reload');
  await act(async () => {
    root.unmount();
  });
  container.remove();
  container = document.createElement('div');
  container.id = 'root';
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(React.createElement(App));
  });
  await waitFor(() => container.querySelectorAll('.streamer-row').length === 12, 'the watchlist rows after reload');
  await waitFor(
    () => leftHandle()?.getAttribute('aria-valuenow') === '288',
    'the saved left width after reload',
  );
  check(
    'the saved theme returns after the app reloads',
    document.documentElement.dataset.theme === 'ocean' &&
      window.localStorage.getItem(THEME_CACHE_KEY) === 'ocean' &&
      themeMeta.getAttribute('content') === themeColor('ocean'),
    JSON.stringify({ theme: document.documentElement.dataset.theme, cached: window.localStorage.getItem(THEME_CACHE_KEY), meta: themeMeta.getAttribute('content') }),
  );
  check(
    'the saved fun profile picture returns after the app reloads',
    user.avatarSeed === 8 &&
      container.querySelector('.sidebar .avatar-44')?.getAttribute('src') === makeAvatar('Mia Chen', 8),
    JSON.stringify({ seed: user.avatarSeed, sidebar: container.querySelector('.sidebar .avatar-44')?.getAttribute('src')?.length }),
  );
  check(
    'saved side column widths return after the app reloads',
    leftHandle()?.getAttribute('aria-valuenow') === '288' &&
      rightHandle()?.getAttribute('aria-valuenow') === '292' &&
      shell()?.style.getPropertyValue('--sidebar-width').trim() === '288px' &&
      JSON.stringify(savedSidePrefs()) === JSON.stringify({ left: 288 }),
    JSON.stringify({ left: leftHandle()?.getAttribute('aria-valuenow'), prefs: savedSidePrefs() }),
  );

  // ---------- System theme follows the device light/dark setting ----------
  await openSettings();
  await selectTheme('system');
  await waitFor(() => selectedThemeLabel() === 'System', 'the System theme selection');
  await waitFor(() => document.documentElement.dataset.theme === 'lavender', 'the System light preview');
  check(
    'System previews the light palette on a light device without overwriting the saved cache',
    selectedThemeLabel() === 'System' &&
      document.documentElement.dataset.theme === 'lavender' &&
      themeMeta.getAttribute('content') === themeColor(SYSTEM_LIGHT_THEME) &&
      appearanceFootnote() === 'System follows your device. This device is light, so System uses Lavender.' &&
      window.localStorage.getItem(THEME_CACHE_KEY) === 'ocean' &&
      user.theme === 'ocean',
    JSON.stringify({ selected: selectedThemeLabel(), theme: document.documentElement.dataset.theme, footnote: appearanceFootnote(), cached: window.localStorage.getItem(THEME_CACHE_KEY), meta: themeMeta.getAttribute('content'), saved: user.theme }),
  );
  await setPrefersDark(true);
  await waitFor(() => document.documentElement.dataset.theme === 'midnight', 'the System dark preview');
  check(
    'System previews the dark palette when the device setting turns dark',
    selectedThemeLabel() === 'System' &&
      document.documentElement.dataset.theme === 'midnight' &&
      themeMeta.getAttribute('content') === themeColor(SYSTEM_DARK_THEME) &&
      appearanceFootnote() === 'System follows your device. This device is dark, so System uses Midnight.' &&
      window.localStorage.getItem(THEME_CACHE_KEY) === 'ocean' &&
      user.theme === 'ocean',
    JSON.stringify({ selected: selectedThemeLabel(), theme: document.documentElement.dataset.theme, footnote: appearanceFootnote(), cached: window.localStorage.getItem(THEME_CACHE_KEY), meta: themeMeta.getAttribute('content'), saved: user.theme }),
  );
  await clickSettingsButton('Save changes');
  await waitFor(() => !container.querySelector('.modal'), 'the Settings dialog to close after saving System');
  await waitFor(
    () => user.theme === 'system' && window.localStorage.getItem(THEME_CACHE_KEY) === 'system',
    'the saved System preference',
  );
  check(
    'Save stores System as the theme preference while keeping the dark device palette',
    user.theme === 'system' &&
      document.documentElement.dataset.theme === 'midnight' &&
      window.localStorage.getItem(THEME_CACHE_KEY) === 'system' &&
      themeMeta.getAttribute('content') === themeColor(SYSTEM_DARK_THEME),
    JSON.stringify({ saved: user.theme, theme: document.documentElement.dataset.theme, cached: window.localStorage.getItem(THEME_CACHE_KEY), meta: themeMeta.getAttribute('content') }),
  );
  const bootTheme = resolveTheme(themeLib.readCachedTheme(), themeLib.prefersDarkScheme());
  themeLib.applyTheme(bootTheme);
  check(
    'the shared boot theme helper resolves a cached System choice from the device setting',
    bootTheme === SYSTEM_DARK_THEME &&
      themeLib.readCachedTheme() === 'system' &&
      document.documentElement.dataset.theme === 'midnight' &&
      themeMeta.getAttribute('content') === themeColor(SYSTEM_DARK_THEME),
    JSON.stringify({ bootTheme, cached: themeLib.readCachedTheme(), theme: document.documentElement.dataset.theme, meta: themeMeta.getAttribute('content') }),
  );
  await setPrefersDark(false);
  await waitFor(
    () => document.documentElement.dataset.theme === 'lavender',
    'the saved System theme to follow a light device',
  );
  check(
    'the saved System theme follows the device setting when it changes',
    user.theme === 'system' &&
      document.documentElement.dataset.theme === 'lavender' &&
      themeMeta.getAttribute('content') === themeColor(SYSTEM_LIGHT_THEME) &&
      window.localStorage.getItem(THEME_CACHE_KEY) === 'system',
    JSON.stringify({ saved: user.theme, theme: document.documentElement.dataset.theme, cached: window.localStorage.getItem(THEME_CACHE_KEY), meta: themeMeta.getAttribute('content') }),
  );
  await setPrefersDark(true);
  await waitFor(
    () => document.documentElement.dataset.theme === 'midnight',
    'the saved System theme to follow a dark device',
  );
  check(
    'the saved System theme returns to the dark palette on a dark device',
    document.documentElement.dataset.theme === 'midnight' &&
      themeMeta.getAttribute('content') === themeColor(SYSTEM_DARK_THEME) &&
      window.localStorage.getItem(THEME_CACHE_KEY) === 'system',
    JSON.stringify({ theme: document.documentElement.dataset.theme, cached: window.localStorage.getItem(THEME_CACHE_KEY), meta: themeMeta.getAttribute('content') }),
  );
  // A fresh app render restores the cached System choice and resolves it for the current device setting.
  await act(async () => {
    root.unmount();
  });
  container.remove();
  container = document.createElement('div');
  container.id = 'root';
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(React.createElement(App));
  });
  await waitFor(
    () => container.querySelectorAll('.streamer-row').length === 12,
    'the watchlist rows after the System theme reload',
  );
  await waitFor(
    () => document.documentElement.dataset.theme === 'midnight',
    'the cached System theme after reload',
  );
  check(
    'a cached System choice resolves to the dark palette on a fresh render for a dark device',
    document.documentElement.dataset.theme === 'midnight' &&
      window.localStorage.getItem(THEME_CACHE_KEY) === 'system' &&
      themeMeta.getAttribute('content') === themeColor(SYSTEM_DARK_THEME) &&
      user.theme === 'system',
    JSON.stringify({ saved: user.theme, theme: document.documentElement.dataset.theme, cached: window.localStorage.getItem(THEME_CACHE_KEY), meta: themeMeta.getAttribute('content') }),
  );

  // Electron may not refresh a hidden window's media query, so the preload snapshot must win over a stale query.
  const windowBackgrounds = [];
  const systemThemeCallbacks = new Set();
  let bridgeSystemDark = false;
  let systemThemeSubscribed = 0;
  let systemThemeUnsubscribed = 0;
  let bridgeReads = 0;
  window.desktop = {
    isDesktop: true,
    getSystemTheme: () => {
      bridgeReads += 1;
      return bridgeSystemDark;
    },
    onSystemThemeChange: (callback) => {
      systemThemeCallbacks.add(callback);
      systemThemeSubscribed += 1;
      return () => {
        systemThemeCallbacks.delete(callback);
        systemThemeUnsubscribed += 1;
      };
    },
    setWindowBackground: (color) => windowBackgrounds.push(color),
  };
  const pushSystemTheme = async (isDark) => {
    bridgeSystemDark = isDark;
    await act(async () => {
      for (const callback of [...systemThemeCallbacks]) callback(isDark);
    });
  };
  // First paint uses the same synchronous native snapshot while the media query is still dark.
  const electronBootTheme = resolveTheme(themeLib.readCachedTheme(), themeLib.prefersDarkScheme());
  themeLib.applyTheme(electronBootTheme);
  check(
    'the Electron boot path uses the synchronous native theme for first paint instead of a stale dark media query',
    darkScheme.matches === true &&
      themeLib.prefersDarkScheme() === false &&
      electronBootTheme === SYSTEM_LIGHT_THEME &&
      document.documentElement.dataset.theme === 'lavender' &&
      themeMeta.getAttribute('content') === themeColor(SYSTEM_LIGHT_THEME) &&
      windowBackgrounds.at(-1) === themeBackground(SYSTEM_LIGHT_THEME),
    JSON.stringify({ mediaDark: darkScheme.matches, prefersDark: themeLib.prefersDarkScheme(), bootTheme: electronBootTheme, theme: document.documentElement.dataset.theme, background: windowBackgrounds.at(-1), meta: themeMeta.getAttribute('content') }),
  );
  await act(async () => {
    root.unmount();
  });
  container.remove();
  container = document.createElement('div');
  container.id = 'root';
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(React.createElement(App));
  });
  await waitFor(
    () => container.querySelectorAll('.streamer-row').length === 12 && document.documentElement.dataset.theme === 'lavender',
    'the Electron System theme to use the native light value while the media query is stale',
  );
  check(
    'the Electron desktop bridge overrides a stale dark media query with the native light setting',
    darkScheme.matches === true &&
      document.documentElement.dataset.theme === 'lavender' &&
      themeMeta.getAttribute('content') === themeColor(SYSTEM_LIGHT_THEME) &&
      windowBackgrounds.at(-1) === themeBackground(SYSTEM_LIGHT_THEME) &&
      systemThemeSubscribed === 1 &&
      bridgeReads >= 1,
    JSON.stringify({ mediaDark: darkScheme.matches, theme: document.documentElement.dataset.theme, background: windowBackgrounds.at(-1), subscribed: systemThemeSubscribed, reads: bridgeReads, meta: themeMeta.getAttribute('content') }),
  );
  await pushSystemTheme(true);
  await waitFor(() => document.documentElement.dataset.theme === 'midnight', 'the pushed native dark theme');
  check(
    'a pushed native dark setting switches the Electron window to Midnight and its dark background',
    document.documentElement.dataset.theme === 'midnight' &&
      themeMeta.getAttribute('content') === themeColor(SYSTEM_DARK_THEME) &&
      windowBackgrounds.at(-1) === themeBackground(SYSTEM_DARK_THEME),
    JSON.stringify({ theme: document.documentElement.dataset.theme, background: windowBackgrounds.at(-1), meta: themeMeta.getAttribute('content') }),
  );
  await pushSystemTheme(false);
  await waitFor(() => document.documentElement.dataset.theme === 'lavender', 'the pushed native light theme');
  check(
    'a pushed native light setting switches the Electron window back to Lavender and the light background',
    document.documentElement.dataset.theme === 'lavender' &&
      windowBackgrounds.at(-1) === themeBackground(SYSTEM_LIGHT_THEME),
    JSON.stringify({ theme: document.documentElement.dataset.theme, background: windowBackgrounds.at(-1) }),
  );
  await act(async () => {
    root.unmount();
  });
  root = null;
  container.remove();
  container = null;
  delete window.desktop;
  check(
    'unmounting the Electron app stops listening for system theme changes',
    systemThemeUnsubscribed === 1 && systemThemeSubscribed === 1 && systemThemeCallbacks.size === 0,
    JSON.stringify({ subscribed: systemThemeSubscribed, unsubscribed: systemThemeUnsubscribed, listeners: systemThemeCallbacks.size }),
  );

  // ---------- Lurk tab, lurk slots, separate tracking and separate recommendations ----------
  container = document.createElement('div');
  container.id = 'root';
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(React.createElement(App));
  });
  await waitFor(
    () =>
      container.querySelectorAll('.streamer-row').length === 12 &&
      Boolean(container.querySelector('.hangout-card')) &&
      Boolean(container.querySelector('.rail-recommend-card')) &&
      container.querySelectorAll('.rail-recommend-card [role="tab"]').length === 2,
    'the app with tabbed hangout and lurk recommendations',
  );
  const hangoutSection = container.querySelector('.hangout-section');
  const panelTab = (name) =>
    [...(hangoutSection?.querySelectorAll('[role="tab"]') ?? [])].find((button) =>
      normalizedText(button).startsWith(name),
    );
  const recommendCard = () => container.querySelector('.rail-recommend-card');
  const recommendTab = (kind) =>
    [...(recommendCard()?.querySelectorAll('[role="tab"]') ?? [])].find(
      (button) => normalizedText(button) === (kind === 'hangout' ? 'Hangouts' : 'Lurks'),
    );
  const cardFor = (kind) => (recommendCard()?.getAttribute('data-kind') === kind ? recommendCard() : null);
  const pickNamesIn = (kind) =>
    [...(cardFor(kind)?.querySelectorAll('.rail-rec-row, .rail-lurk-row') ?? [])].map(
      (row) => normalizedText(row.querySelector('.rail-row-text strong')),
    );
  check(
    'the sidebar adds Hangout and Lurk tabs with two lurk boxes',
    normalizedText(panelTab('Hangout')) === 'Hangout' &&
      normalizedText(panelTab('Lurk')).startsWith('Lurk') &&
      panelTab('Hangout')?.getAttribute('aria-selected') === 'true',
    normalizedText(hangoutSection),
  );
  await act(async () => {
    panelTab('Lurk')?.click();
  });
  await waitFor(() => container.querySelectorAll('.lurk-box').length === 2, 'two lurk boxes');
  const lurkBoxes = () => [...container.querySelectorAll('.lurk-box')];
  check(
    'the Lurk tab shows Lurk 1 and Lurk 2 boxes that start empty',
    panelTab('Lurk')?.getAttribute('aria-selected') === 'true' &&
      lurkBoxes().length === 2 &&
      lurkBoxes().map((box) => normalizedText(box.querySelector('.lurk-box-label'))).join('|') === 'Lurk 1|Lurk 2' &&
      lurkBoxes().every((box) => box.classList.contains('is-empty')),
    JSON.stringify(lurkBoxes().map((box) => normalizedText(box))),
  );
  check(
    'the Recommended card has Hangouts and Lurks tabs',
    container.querySelectorAll('.rail-recommend-card').length === 1 &&
      normalizedText(recommendCard()?.querySelector('.rail-title')) === 'Recommended hangouts' &&
      recommendCard()?.querySelector('[role="tablist"]')?.getAttribute('aria-label') === 'Recommendation type' &&
      normalizedText(recommendTab('hangout')) === 'Hangouts' &&
      normalizedText(recommendTab('lurk')) === 'Lurks' &&
      recommendTab('hangout')?.getAttribute('aria-selected') === 'true' &&
      recommendTab('lurk')?.getAttribute('aria-selected') === 'false' &&
      recommendTab('hangout')?.getAttribute('aria-controls') === 'recommend-hangout-panel' &&
      Boolean(container.querySelector('#recommend-hangout-panel[role="tabpanel"]')) &&
      cardFor('lurk') === null &&
      pickNamesIn('hangout').join(',') === 'Mossy Mic,Nova Craft',
    JSON.stringify({ tabs: [normalizedText(recommendTab('hangout')), normalizedText(recommendTab('lurk'))], hangout: pickNamesIn('hangout') }),
  );
  await act(async () => {
    recommendTab('lurk')?.click();
  });
  await waitFor(
    () => cardFor('lurk') && normalizedText(cardFor('lurk')?.querySelector('.rail-title')) === 'Recommended lurks',
    'the Recommended lurks tab',
  );
  check(
    'the Lurks tab shows lurk picks and rules and hides hangout picks',
    recommendTab('lurk')?.getAttribute('aria-selected') === 'true' &&
      recommendTab('hangout')?.getAttribute('aria-selected') === 'false' &&
      recommendTab('lurk')?.getAttribute('aria-controls') === 'recommend-lurk-panel' &&
      Boolean(container.querySelector('#recommend-lurk-panel[role="tabpanel"]')) &&
      cardFor('hangout') === null &&
      container.querySelectorAll('.rail-recommend-card').length === 1 &&
      pickNamesIn('lurk').join(',') === 'Nova Craft' &&
      (cardFor('lurk')?.querySelector('.rail-lurk-main')?.getAttribute('aria-label') ?? '').startsWith(
        'Lurk on Nova Craft:',
      ) &&
      normalizedText(cardFor('lurk')?.querySelector('.rail-footnote')).includes('Uses last lurk time.') &&
      normalizedText(cardFor('lurk')?.querySelector('.rail-head-hint')) === 'Click to lurk',
    JSON.stringify({ lurk: pickNamesIn('lurk'), lurkText: normalizedText(cardFor('lurk')) }),
  );
  await act(async () => {
    cardFor('lurk')?.querySelector('.rail-lurk-main')?.click();
  });
  await waitFor(
    () =>
      lurks[0]?.login === 'novacraft' &&
      Boolean(container.querySelector('.lurk-box[data-slot="1"].is-active')) &&
      panelTab('Lurk')?.getAttribute('aria-selected') === 'true',
    'the first lurk from Recommended lurks',
  );
  const novaRowAfterLurk = container.querySelector('.streamer-row[data-login="novacraft"]');
  check(
    'starting a lurk from Recommended lurks fills Lurk 1, copies the statement, and tracks last lurk separately',
    normalizedText(container.querySelector('.lurk-box[data-slot="1"] .lurk-person-text strong')) === 'Nova Craft' &&
      clipboardWrites.includes('currently lurking at https://twitch.tv/novacraft') &&
      normalizedText(novaRowAfterLurk?.querySelector('.lurked-cell')) === 'Just now' &&
      normalizedText(novaRowAfterLurk?.querySelector('.visited-cell')).startsWith('8 days ago') &&
      normalizedText(novaRowAfterLurk?.querySelector('.visit-streak')) === '1' &&
      novaRowAfterLurk?.querySelector('.visit-streak')?.getAttribute('title') ===
        'Watched or lurked on 1 live stream in a row' &&
      novaRowAfterLurk?.querySelector('.lurk-action')?.getAttribute('aria-pressed') === 'true' &&
      container.querySelector('.streamer-row[data-login="kettlenerd"]')?.classList.contains('is-hangout') &&
      weeklyRecap.lurks === 4 &&
      normalizedText(cardFor('lurk')?.querySelector('.rail-empty')).includes('only one other stream while you hang out') &&
      normalizedText(container.querySelector('.lurk-rule-note')) === 'While you hang out, you can lurk on one other stream.',
    JSON.stringify({
      lurks,
      ruleNote: normalizedText(container.querySelector('.lurk-rule-note')),
      lurkCell: normalizedText(novaRowAfterLurk?.querySelector('.lurked-cell')),
      hangoutCell: normalizedText(novaRowAfterLurk?.querySelector('.visited-cell')),
      lurkText: normalizedText(cardFor('lurk')),
    }),
  );
  await act(async () => {
    recommendTab('hangout')?.click();
  });
  await waitFor(
    () => cardFor('hangout') && pickNamesIn('hangout').join(',') === 'Mossy Mic',
    'the Hangouts tab after starting a lurk',
  );
  check(
    'the Hangouts tab drops the watched pick after a lurk starts',
    recommendTab('hangout')?.getAttribute('aria-selected') === 'true' &&
      cardFor('hangout') !== null &&
      cardFor('lurk') === null &&
      pickNamesIn('hangout').join(',') === 'Mossy Mic',
    JSON.stringify({ picks: pickNamesIn('hangout'), kind: recommendCard()?.getAttribute('data-kind') }),
  );
  await act(async () => {
    container.querySelector('.streamer-row[data-login="mossy_mic"] .lurk-action')?.click();
  });
  await waitFor(
    () => (container.querySelector('.toast-stack')?.textContent ?? '').includes('only one other stream'),
    'the error when trying a second lurk while hanging out',
  );
  check(
    'you cannot hang out and lurk on two streams',
    lurks[0]?.login === 'novacraft' && lurks[1] === null && !lurkBoxes()[1]?.classList.contains('is-active'),
    JSON.stringify({ lurks, toasts: container.querySelector('.toast-stack')?.textContent }),
  );
  await act(async () => {
    panelTab('Hangout')?.click();
  });
  await waitFor(() => Boolean(container.querySelector('.hangout-card')), 'the hangout card after switching tabs');
  await act(async () => {
    [...(container.querySelectorAll('.hangout-card .hangout-actions button') ?? [])]
      .find((button) => normalizedText(button).includes('End'))
      ?.click();
  });
  await waitFor(() => hangout === null && lurks[0]?.login === 'novacraft', 'ending the hangout while a lurk runs');
  await act(async () => {
    panelTab('Lurk')?.click();
  });
  await waitFor(() => container.querySelectorAll('.lurk-box').length === 2, 'the lurk boxes after ending the hangout');
  await act(async () => {
    container.querySelector('.streamer-row[data-login="mossy_mic"] .lurk-action')?.click();
  });
  await waitFor(
    () =>
      lurks[1]?.login === 'mossy_mic' &&
      Boolean(container.querySelector('.lurk-box[data-slot="2"].is-active')) &&
      weeklyRecap.lurks === 5,
    'the second lurk in Lurk 2',
  );
  await act(async () => {
    recommendTab('lurk')?.click();
  });
  await waitFor(
    () =>
      cardFor('lurk') &&
      normalizedText(cardFor('lurk')?.querySelector('.rail-empty')).includes('Both lurk slots are full'),
    'the full lurk slots message in Recommended lurks',
  );
  const fullLurkCardText = normalizedText(cardFor('lurk'));
  await act(async () => {
    recommendTab('hangout')?.click();
  });
  await waitFor(() => Boolean(cardFor('hangout')), 'the Hangouts tab after two lurks');
  const fullHangoutCardText = normalizedText(cardFor('hangout'));
  check(
    'without a hangout, two lurks run in Lurk 1 and Lurk 2 and the lurk card says both slots are full',
    lurkBoxes().slice(0, 2).every((box) => box.classList.contains('is-active')) &&
      normalizedText(container.querySelector('.lurk-box[data-slot="2"] .lurk-person-text strong')) === 'Mossy Mic' &&
      clipboardWrites.includes('currently lurking at https://twitch.tv/mossy_mic') &&
      fullLurkCardText.includes('Both lurk slots are full') &&
      normalizedText(container.querySelector('.lurk-rule-note')) ===
        'Both lurk slots are busy. Watch a friend to choose which lurk to replace.' &&
      !fullHangoutCardText.includes('End one lurk before you start a hangout.'),
    JSON.stringify({
      lurks,
      ruleNote: normalizedText(container.querySelector('.lurk-rule-note')),
      lurkCard: fullLurkCardText,
      hangoutCard: fullHangoutCardText,
    }),
  );
  await act(async () => {
    container.querySelector('.streamer-row[data-login="kettlenerd"] .btn-watch')?.click();
  });
  await waitFor(() => Boolean(container.querySelector('.modal .replace-lurk-option')), 'the replace lurk prompt');
  const replaceOptions = () => [...container.querySelectorAll('.replace-lurk-option')];
  check(
    'Watch with two streams up asks which lurk to replace and leaves both lurks running until you pick',
    hangout === null &&
      lurks[0]?.login === 'novacraft' &&
      lurks[1]?.login === 'mossy_mic' &&
      normalizedText(container.querySelector('.modal-head h2')) === 'Replace a lurk?' &&
      normalizedText(container.querySelector('.modal-head p')) === 'Start hanging out with Kettle Nerd and keep one lurk.' &&
      normalizedText(container.querySelector('.replace-lurk-copy')) ===
        'Both lurk slots are running. Pick the lurk to replace. The other lurk keeps its timer.' &&
      replaceOptions().length === 2 &&
      replaceOptions()
        .map((option) => normalizedText(option.querySelector('.replace-lurk-slot')))
        .join('|') === 'Replace Lurk 1|Replace Lurk 2' &&
      normalizedText(replaceOptions()[0].querySelector('strong')) === 'Nova Craft' &&
      normalizedText(replaceOptions()[1].querySelector('strong')) === 'Mossy Mic' &&
      normalizedText(replaceOptions()[0].querySelector('.replace-lurk-note')) === 'Ends this lurk and keeps Lurk 2: Mossy Mic.' &&
      normalizedText(replaceOptions()[1].querySelector('.replace-lurk-note')) === 'Ends this lurk and keeps Lurk 1: Nova Craft.',
    JSON.stringify({ hangout, lurks, modal: normalizedText(container.querySelector('.modal')) }),
  );
  await act(async () => {
    container.querySelector('.modal-foot .btn-quiet')?.click();
  });
  await waitFor(() => !container.querySelector('.modal'), 'closing the replace lurk prompt with Cancel');
  check(
    'Cancel keeps both lurks and does not start a hangout',
    hangout === null && lurks[0]?.login === 'novacraft' && lurks[1]?.login === 'mossy_mic',
    JSON.stringify({ hangout, lurks }),
  );
  await act(async () => {
    container.querySelector('.streamer-row[data-login="kettlenerd"] .btn-watch')?.click();
  });
  await waitFor(() => Boolean(container.querySelector('.replace-lurk-option[data-slot="1"]')), 'the replace lurk prompt again');
  const clipboardBeforeReplace = clipboardWrites.length;
  await act(async () => {
    container.querySelector('.replace-lurk-option[data-slot="1"]')?.click();
  });
  await waitFor(
    () => hangout?.login === 'kettlenerd' && lurks[0] === null && lurks[1]?.login === 'mossy_mic' && !container.querySelector('.modal'),
    'replacing Lurk 1 with a hangout on Kettle Nerd',
  );
  await act(async () => {
    recommendTab('lurk')?.click();
  });
  await waitFor(
    () => normalizedText(cardFor('lurk')?.querySelector('.rail-empty')).includes('only one other stream while you hang out'),
    'the lurk recommendations after replacing a lurk',
  );
  check(
    'picking Lurk 1 ends that lurk, keeps Lurk 2, and starts the hangout with Undo',
    normalizedText(container.querySelector('.hangout-card')).includes('Kettle Nerd') &&
      container.querySelector('.streamer-row[data-login="kettlenerd"]')?.classList.contains('is-hangout') &&
      container.querySelector('.streamer-row[data-login="novacraft"] .lurk-action')?.getAttribute('aria-pressed') === 'false' &&
      container.querySelector('.streamer-row[data-login="mossy_mic"] .lurk-action')?.getAttribute('aria-pressed') === 'true' &&
      clipboardWrites.length === clipboardBeforeReplace + 1 &&
      clipboardWrites.at(-1) === 'currently hanging out at https://twitch.tv/kettlenerd' &&
      (container.querySelector('.toast-stack')?.textContent ?? '').includes('Hanging out with Kettle Nerd in place of Lurk 1.') &&
      normalizedText(container.querySelector('.side-undo-btn')).includes('Watched Kettle Nerd') &&
      panelTab('Hangout')?.getAttribute('aria-selected') === 'true' &&
      normalizedText(cardFor('lurk')?.querySelector('.rail-empty')).includes('only one other stream while you hang out'),
    JSON.stringify({
      hangout,
      lurks,
      toast: container.querySelector('.toast-stack')?.textContent,
      undo: normalizedText(container.querySelector('.side-undo-btn')),
    }),
  );
  await act(async () => {
    container.querySelector('.side-undo-btn')?.click();
  });
  await waitFor(
    () => hangout === null && lurks[0]?.login === 'novacraft' && lurks[1]?.login === 'mossy_mic',
    'Undo to bring back both lurks',
  );
  check(
    'Undo after a replacement brings back both lurks and clears the hangout',
    hangout === null && lurks[0]?.login === 'novacraft' && lurks[1]?.login === 'mossy_mic',
    JSON.stringify({ hangout, lurks }),
  );
  await act(async () => {
    container.querySelector('.streamer-row[data-login="kettlenerd"] .btn-watch')?.click();
  });
  await waitFor(() => Boolean(container.querySelector('.replace-lurk-option[data-slot="2"]')), 'the replace lurk prompt for Lurk 2');
  await act(async () => {
    container.querySelector('.replace-lurk-option[data-slot="2"]')?.click();
  });
  await waitFor(
    () => hangout?.login === 'kettlenerd' && lurks[0]?.login === 'novacraft' && lurks[1] === null && !container.querySelector('.modal'),
    'replacing Lurk 2 with a hangout on Kettle Nerd',
  );
  await act(async () => {
    panelTab('Lurk')?.click();
  });
  await waitFor(() => container.querySelectorAll('.lurk-box').length === 2, 'the lurk boxes after replacing Lurk 2');
  check(
    'picking Lurk 2 keeps Lurk 1 and starts the hangout',
    normalizedText(container.querySelector('.lurk-box[data-slot="1"] .lurk-person-text strong')) === 'Nova Craft' &&
      container.querySelector('.lurk-box[data-slot="2"]')?.classList.contains('is-empty') &&
      (container.querySelector('.toast-stack')?.textContent ?? '').includes('Hanging out with Kettle Nerd in place of Lurk 2.') &&
      streamers.find((streamer) => streamer.login === 'mossy_mic')?.lastLurkedAt !== null,
    JSON.stringify({ hangout, lurks, toast: container.querySelector('.toast-stack')?.textContent }),
  );
  await act(async () => {
    container.querySelector('.side-undo-btn')?.click();
  });
  await waitFor(
    () => hangout === null && lurks[0]?.login === 'novacraft' && lurks[1]?.login === 'mossy_mic',
    'Undo to return to both lurks for the End checks',
  );
  await act(async () => {
    panelTab('Lurk')?.click();
  });
  await waitFor(() => container.querySelectorAll('.lurk-box').length === 2, 'the lurk boxes after the second Undo');
  await act(async () => {
    container.querySelector('.streamer-row[data-login="novacraft"] .btn-watch')?.click();
  });
  await waitFor(
    () =>
      hangout?.login === 'novacraft' &&
      lurks[0] === null &&
      lurks[1]?.login === 'mossy_mic' &&
      !container.querySelector('.modal'),
    'watching Nova Craft while both lurks run',
  );
  check(
    'Watch on a streamer in a lurk slot with two active lurks starts the hangout without a prompt and keeps the other lurk',
    hangout?.login === 'novacraft' &&
      lurks[0] === null &&
      lurks[1]?.login === 'mossy_mic' &&
      !container.querySelector('.modal') &&
      container.querySelector('.streamer-row[data-login="novacraft"]')?.classList.contains('is-hangout') &&
      container.querySelector('.streamer-row[data-login="mossy_mic"] .lurk-action')?.getAttribute('aria-pressed') === 'true' &&
      (container.querySelector('.toast-stack')?.textContent ?? '').includes('Hanging out with Nova Craft.'),
    JSON.stringify({ hangout, lurks, modal: Boolean(container.querySelector('.modal')) }),
  );
  await act(async () => {
    container.querySelector('.side-undo-btn')?.click();
  });
  await waitFor(
    () => hangout === null && lurks[0]?.login === 'novacraft' && lurks[1]?.login === 'mossy_mic',
    'Undo to keep both lurks for the End checks',
  );
  await act(async () => {
    panelTab('Lurk')?.click();
  });
  await waitFor(() => container.querySelectorAll('.lurk-box').length === 2, 'the lurk boxes after watching Nova Craft');
  await act(async () => {
    container.querySelector('.lurk-box[data-slot="1"] .lurk-end-btn')?.click();
  });
  await waitFor(
    () => lurks[0] === null && lurks[1]?.login === 'mossy_mic' && Boolean(container.querySelector('.lurk-box[data-slot="1"].is-empty')),
    'ending Lurk 1 while Lurk 2 keeps running',
  );
  check(
    'End stops only that lurk, keeps last lurk tracked, and offers Undo',
    normalizedText(container.querySelector('.side-undo-btn')).includes('Ended lurk on Nova Craft') &&
      normalizedText(container.querySelector('.lurk-box[data-slot="2"] .lurk-person-text strong')) === 'Mossy Mic' &&
      (container.querySelector('.toast-stack')?.textContent ?? '').includes('Lurk 1 ended. The timer stopped.') &&
      streamers.find((streamer) => streamer.login === 'novacraft')?.lastLurkedAt !== null,
    JSON.stringify({ undo: normalizedText(container.querySelector('.side-undo-btn')), lurks }),
  );
  await act(async () => {
    container.querySelector('.side-undo-btn')?.click();
  });
  await waitFor(
    () => lurks[0]?.login === 'novacraft' && Boolean(container.querySelector('.lurk-box[data-slot="1"].is-active')),
    'Undo to restore Lurk 1',
  );
  const writesBeforeLurkCopy = clipboardWrites.length;
  await act(async () => {
    container.querySelector('.lurk-box[data-slot="1"] .lurk-copy-btn')?.click();
  });
  await waitFor(
    () => normalizedText(container.querySelector('.lurk-box[data-slot="1"] .lurk-copy-btn')) === 'Copied!',
    'the lurk copy confirmation',
  );
  check(
    'Undo restores the ended lurk and each lurk box has its own Copy button',
    clipboardWrites.length === writesBeforeLurkCopy + 1 &&
      clipboardWrites.at(-1) === 'currently lurking at https://twitch.tv/novacraft' &&
      normalizedText(container.querySelector('.lurk-box[data-slot="1"] .lurk-timer-label')) === '' &&
      Boolean(container.querySelector('.lurk-box[data-slot="1"] .lurk-timer')),
    JSON.stringify({ copies: clipboardWrites.slice(writesBeforeLurkCopy), lurks }),
  );

  check('no page errors occurred', pageError === '', pageError);
} catch (error) {
  failures.push('UI flow check');
  console.log(`FAIL UI flow check — ${String(error?.message || error).split('\n')[0]}`);
} finally {
  try {
    if (root) await act(async () => root.unmount());
  } catch {
    // Ignore cleanup errors.
  }
  if (container) container.remove();
  if (vite) await vite.close().catch(() => {});
  await window.happyDOM.close().catch(() => {});
}

if (failures.length > 0) {
  console.log(`\n${failures.length} UI check(s) failed.`);
  process.exit(1);
}
console.log(`All ${passed} UI checks passed.`);
process.exit(0);
