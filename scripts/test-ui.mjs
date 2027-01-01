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
let undo = null;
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
    const visitedThisWeek =
      Boolean(watched.lastVisitedAt) && now - Date.parse(watched.lastVisitedAt) <= RECAP_WINDOW_MS;
    const startsHangout = !hangout || hangout.login !== login;
    saveSnapshot(`Watched ${watched.displayName}`);
    const at = new Date().toISOString();
    const updated = { ...watched, lastVisitedAt: at };
    streamers = streamers.map((streamer, streamerIndex) => (streamerIndex === index ? updated : streamer));
    if (startsHangout) {
      hangout = { login, startedAt: at };
      weeklyRecap = { ...weeklyRecap, hangouts: weeklyRecap.hangouts + 1 };
    }
    if (!visitedThisWeek) weeklyRecap = { ...weeklyRecap, friendsVisited: weeklyRecap.friendsVisited + 1 };
    undo = { label: `Watched ${watched.displayName}` };
    return jsonResponse(200, {
      streamer: updated,
      hangout,
      statement: `currently hanging out at https://twitch.tv/${login}`,
      undo,
      weeklyRecap,
    });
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
    headerLabels.length === 5 &&
      headerLabels[0] === 'Streamer & status' &&
      !headerLabels.some((label) => /^status$/i.test(label)) &&
      targetCells.length === 5 &&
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
