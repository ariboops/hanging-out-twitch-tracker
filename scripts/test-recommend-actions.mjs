// Small DOM check for the Recommended row actions: click a pick to watch and jump to it in the list.
// Run: npm run test:actions
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Window } from 'happy-dom';
import { createServer } from 'vite';
import { NARROW_RAIL_MAX_WIDTH_PX, NARROW_RAIL_QUERY } from '../shared/layout.mjs';
import { validateRecommendationSettingsPatch } from '../shared/recommend-settings.mjs';
import { RECAP_WINDOW_MS } from '../shared/recap.mjs';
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
globalThis.window = window;
globalThis.document = window.document;
globalThis.HTMLElement = window.HTMLElement;
// Background polling and clock ticks can overlap React act checks; the checks do not need them.
window.setInterval = () => 0;
window.clearInterval = () => {};
Object.defineProperty(globalThis, 'navigator', { value: window.navigator, configurable: true, writable: true });
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
Object.defineProperty(window.navigator, 'clipboard', { value: { writeText: async () => {} }, configurable: true });
window.isSecureContext = true;

// A small in-memory API for the signed-in demo account. It uses the real demo fixtures,
// so the Recommended card shows the same three picks as the app.
const now = Date.now();
const { user, streamers, weeklyRecap: initialRecap } = getDemoAccountPayload(now);
let hangout = null;
let lurks = [null, null];
let weeklyRecap = initialRecap;
let preWatchSnapshot = null;
const apiCalls = [];
const apiBodies = [];
const streakBodies = [];

function jsonResponse(status, data) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

globalThis.fetch = async (input, init = {}) => {
  const url = typeof input === 'string' ? input : input.url;
  const method = (init.method || 'GET').toUpperCase();
  apiCalls.push(`${method} ${url}`);
  if (url === '/api/me' && method === 'PATCH') {
    const body = JSON.parse(String(init.body || '{}'));
    apiBodies.push({ url, method, body });
    if ('recommendations' in body) {
      const result = validateRecommendationSettingsPatch(body.recommendations, user.recommendations);
      if (result.error) return jsonResponse(400, { error: result.error });
      body.recommendations = result.settings;
    }
    Object.assign(user, body);
    return jsonResponse(200, { user });
  }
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
    return jsonResponse(200, {
      user,
      streamers,
      hangout,
      lurks,
      weeklyRecap: { ...weeklyRecap, range: user.recapRange },
      mode: 'demo',
      liveSync: null,
      undo: null,
    });
  }
  if (url === '/api/history' && method === 'GET') {
    return jsonResponse(200, {
      wrap: { ...weeklyRecap, range: user.recapRange },
      events: [
        { type: 'visit', login: 'pixelpilot', at: new Date(now - 60000).toISOString() },
        { type: 'hangout', login: 'lunarae', at: new Date(now - 2 * 60 * 60 * 1000).toISOString() },
      ],
      retentionDays: 60,
    });
  }
  if (url === '/api/undo' && method === 'POST') {
    if (!preWatchSnapshot) return jsonResponse(410, { error: 'There is nothing to undo right now.' });
    const snapshot = preWatchSnapshot;
    preWatchSnapshot = null;
    hangout = snapshot.hangout;
    weeklyRecap = snapshot.weeklyRecap;
    const target = streamers.find((streamer) => streamer.login === 'novacraft');
    if (target) target.lastVisitedAt = snapshot.visitedAt;
    return jsonResponse(200, {
      undone: true,
      undoneLabel: 'Watched Nova Craft',
      user,
      streamers,
      hangout,
      weeklyRecap,
      mode: 'demo',
      liveSync: null,
      undo: null,
    });
  }
  const watchMatch = url.match(/^\/api\/watchlist\/([^/]+)\/watch$/);
  if (watchMatch && method === 'POST') {
    const login = decodeURIComponent(watchMatch[1]);
    const index = streamers.findIndex((streamer) => streamer.login === login);
    if (index < 0) return jsonResponse(404, { error: 'Streamer not found.' });
    const at = new Date().toISOString();
    const watched = streamers[index];
    preWatchSnapshot = { hangout, weeklyRecap, visitedAt: watched.lastVisitedAt };
    const visitedThisWeek =
      Boolean(watched.lastVisitedAt) && Date.now() - Date.parse(watched.lastVisitedAt) <= RECAP_WINDOW_MS;
    const startsHangout = !hangout || hangout.login !== login;
    streamers[index] = { ...watched, lastVisitedAt: at };
    if (startsHangout) {
      hangout = { login, startedAt: at };
      weeklyRecap = { ...weeklyRecap, hangouts: weeklyRecap.hangouts + 1 };
    }
    if (!visitedThisWeek) weeklyRecap = { ...weeklyRecap, friendsVisited: weeklyRecap.friendsVisited + 1 };
    return jsonResponse(200, {
      streamer: streamers[index],
      hangout,
      lurks,
      statement: `currently hanging out at https://twitch.tv/${login}`,
      undo: { label: `Watched ${streamers[index].displayName}` },
      weeklyRecap,
    });
  }
  const editStreakMatch = url.match(/^\/api\/watchlist\/([^/]+)\/streak$/);
  if (editStreakMatch && method === 'PATCH') {
    const login = decodeURIComponent(editStreakMatch[1]);
    const body = JSON.parse(String(init.body || '{}'));
    streakBodies.push({ url, method, body });
    const target = streamers.find((streamer) => streamer.login === login);
    if (!target) return jsonResponse(404, { error: 'Streamer not found.' });
    target.streamStreak = body.current;
    target.streamStreakBest = body.best;
    return jsonResponse(200, { streamer: { ...target }, undo: { label: `Edited streak for ${target.displayName}` } });
  }
  const resetStreakMatch = url.match(/^\/api\/watchlist\/([^/]+)\/streak\/reset$/);
  if (resetStreakMatch && method === 'POST') {
    const login = decodeURIComponent(resetStreakMatch[1]);
    const target = streamers.find((streamer) => streamer.login === login);
    if (!target) return jsonResponse(404, { error: 'Streamer not found.' });
    target.streamStreak = 0;
    return jsonResponse(200, { streamer: { ...target }, undo: null });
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

  container = document.createElement('div');
  container.id = 'root';
  document.body.appendChild(container);
  window.addEventListener('error', (event) => {
    pageError ||= String(event.error?.message || event.message || 'Unknown page error');
  });

  root = createRoot(container);
  await act(async () => {
    root.render(React.createElement(App));
  });
  await waitFor(() => container.querySelectorAll('.rail-rec-row').length === 3, 'three Recommended rows');

  const pickRows = () => [...container.querySelectorAll('.rail-rec-row')];
  const pickRow = (name) =>
    pickRows().find((row) => row.querySelector('.rail-row-text strong')?.textContent === name) ?? null;
  const names = pickRows().map((row) => row.querySelector('.rail-row-text strong')?.textContent ?? '');
  const controlsOk = pickRows().every((row) => {
    const jump = row.querySelector('.rail-rec-jump');
    return (
      Boolean(row.querySelector('.rail-rec-main')) &&
      Boolean(jump?.getAttribute('aria-label')?.startsWith('Show ')) &&
      jump?.textContent.trim() === 'Show in list'
    );
  });
  check(
    'Recommended picks show watch and jump controls',
    names.length === 3 && names.includes('Kettle Nerd') && names.includes('Nova Craft') && controlsOk,
    JSON.stringify(names),
  );
  const recapText = () =>
    (container.querySelector('.rail-recap-line > span:not(.sr-only)')?.textContent ?? '')
      .replace(/\s+/g, ' ')
      .trim();
  check(
    'the watchlist snapshot shows the weekly recap',
    recapText() === '3 hangouts this week · 3 lurks · 5 friends visited.',
    recapText(),
  );
  check(
    'the snapshot explains that the recap counts the last 7 days',
    container.querySelector('.rail-recap-note')?.textContent === 'Counts the last 7 days.',
    container.querySelector('.rail-recap-note')?.textContent ?? '',
  );
  const wrapHighlights = [...container.querySelectorAll('.rail-wrap-list li')].map((item) =>
    (item.textContent ?? '').replace(/\s+/g, ' ').trim(),
  );
  check(
    'the weekly wrap shows the top friend and the new friend',
    wrapHighlights.includes('Top friend: Luna Rae') && wrapHighlights.includes('New friend: Orbit Ollie'),
    JSON.stringify(wrapHighlights),
  );
  const wrapTips = [...container.querySelectorAll('.rail-wrap-list li')]
    .filter((item) => item.classList.contains('rail-wrap-tip'))
    .map((item) => ({ text: (item.textContent ?? '').replace(/\s+/g, ' ').trim(), title: item.getAttribute('title') ?? '' }));
  const topFriendTip = wrapTips.find((item) => item.text.startsWith('Top friend:'));
  const newFriendTip = wrapTips.find((item) => item.text.startsWith('New friend:'));
  check(
    'Top friend and New friend rows explain their meaning on hover',
    topFriendTip?.title ===
      'Most visits in the last 7 days. Each Watch press or Mark visited adds one visit. Ties go to the first username alphabetically.' &&
      newFriendTip?.title ===
        'The friend whose first saved visit in the last 7 days was earliest, not when you added them to your watchlist. Ties go to the first username alphabetically.',
    JSON.stringify({ topFriendTip, newFriendTip }),
  );
  const logButton = container.querySelector('.rail-log-btn');
  await act(async () => {
    logButton.click();
  });
  await waitFor(() => container.querySelectorAll('.log-row').length === 2, 'the hangout log rows');
  const logRows = [...container.querySelectorAll('.log-row')].map((row) =>
    (row.textContent ?? '').replace(/\s+/g, ' ').trim(),
  );
  check(
    'the hangout log opens with recent visits and hangouts',
    container.querySelector('.modal-head h2')?.textContent === 'Hangout log' &&
      logRows[0].includes('Pixel Pilot') &&
      logRows[0].includes('Marked a visit') &&
      logRows[1].includes('Luna Rae') &&
      logRows[1].includes('Started a hangout'),
    JSON.stringify(logRows),
  );
  check(
    'the hangout log shows events without streak controls',
    container.querySelector('.streak-manager, .streak-list, .streak-edit, .streak-reset') === null,
    container.querySelector('.modal-body')?.textContent?.slice(0, 200) ?? '',
  );
  await act(async () => {
    container.querySelector('.modal-close')?.click();
  });
  await waitFor(() => !container.querySelector('.modal'), 'the hangout log to close');
  const streakButton = container.querySelector('.rail-streak-btn');
  check(
    'the watchlist snapshot offers a button for the streak manager',
    Boolean(streakButton) && (streakButton.textContent ?? '').includes('Manage streaks'),
    streakButton?.textContent ?? '',
  );
  await act(async () => {
    streakButton?.click();
  });
  await waitFor(
    () =>
      container.querySelector('.modal-head h2')?.textContent === 'Streak manager' &&
      container.querySelectorAll('.streak-list li').length === 3,
    'the streak manager',
  );
  const streakRowFor = (name) =>
    [...container.querySelectorAll('.streak-list li')].find(
      (row) => row.querySelector('strong')?.textContent === name,
    ) ?? null;
  const streakTextFor = (name) =>
    (streakRowFor(name)?.querySelector('span')?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const streakNames = [...container.querySelectorAll('.streak-list li')].map(
    (row) => row.querySelector('strong')?.textContent ?? '',
  );
  check(
    'the streak manager lists stream streaks with edit and reset buttons',
    streakNames.join(',') === 'Pixel Pilot,Kettle Nerd,Luna Rae' &&
      streakTextFor('Pixel Pilot') === '3 streams in a row · best 5' &&
      streakTextFor('Luna Rae') === '2 streams in a row' &&
      container.querySelectorAll('.streak-edit').length === 3 &&
      container.querySelectorAll('.streak-reset').length === 3,
    JSON.stringify({ streakNames, pixel: streakTextFor('Pixel Pilot'), luna: streakTextFor('Luna Rae') }),
  );
  const setInput = (input, value) => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(input, value);
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
  };
  const streakInput = (name, label) =>
    streakRowFor(name)?.querySelector(`input[aria-label="${label} streak for ${name}"]`) ?? null;
  await act(async () => {
    streakRowFor('Pixel Pilot')?.querySelector('.streak-edit')?.click();
  });
  await waitFor(
    () => Boolean(streakRowFor('Pixel Pilot')?.querySelector('.streak-form')),
    'the Pixel Pilot streak edit form',
  );
  check(
    'Edit opens a streak form with the current and best counts',
    streakInput('Pixel Pilot', 'Current')?.value === '3' &&
      streakInput('Pixel Pilot', 'Best')?.value === '5',
    JSON.stringify({
      current: streakInput('Pixel Pilot', 'Current')?.value,
      best: streakInput('Pixel Pilot', 'Best')?.value,
    }),
  );
  await act(async () => {
    streakInput('Pixel Pilot', 'Current')?.dispatchEvent(
      new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    );
  });
  await waitFor(
    () =>
      !streakRowFor('Pixel Pilot')?.querySelector('.streak-form') &&
      container.querySelector('.modal-head h2')?.textContent === 'Streak manager',
    'Escape to cancel the streak edit and keep the manager open',
  );
  check(
    'Escape cancels a streak edit without closing the streak manager',
    container.querySelector('.modal-head h2')?.textContent === 'Streak manager' &&
      streakRowFor('Pixel Pilot') !== null &&
      !streakRowFor('Pixel Pilot')?.querySelector('.streak-form'),
    JSON.stringify({ title: container.querySelector('.modal-head h2')?.textContent }),
  );
  await act(async () => {
    streakRowFor('Pixel Pilot')?.querySelector('.streak-edit')?.click();
  });
  await waitFor(
    () => Boolean(streakRowFor('Pixel Pilot')?.querySelector('.streak-form')),
    'the Pixel Pilot streak edit form to reopen',
  );
  const editCallsBefore = apiCalls.filter((call) => /^PATCH .*\/streak$/.test(call)).length;
  await act(async () => {
    setInput(streakInput('Pixel Pilot', 'Current'), '9');
    setInput(streakInput('Pixel Pilot', 'Best'), '4');
  });
  await act(async () => {
    streakRowFor('Pixel Pilot')?.querySelector('.streak-save')?.click();
  });
  await waitFor(
    () =>
      streakRowFor('Pixel Pilot')?.querySelector('.streak-error')?.textContent ===
      'Best must be at least the current streak.',
    'the streak edit validation error',
  );
  const editCallsAfterInvalid = apiCalls.filter((call) => /^PATCH .*\/streak$/.test(call)).length;
  check(
    'the streak form rejects a best count below the current count',
    editCallsAfterInvalid === editCallsBefore &&
      streakRowFor('Pixel Pilot')?.querySelector('.streak-error')?.textContent ===
        'Best must be at least the current streak.',
    JSON.stringify({
      calls: editCallsAfterInvalid - editCallsBefore,
      error: streakRowFor('Pixel Pilot')?.querySelector('.streak-error')?.textContent,
    }),
  );
  await act(async () => {
    setInput(streakInput('Pixel Pilot', 'Current'), '6');
    setInput(streakInput('Pixel Pilot', 'Best'), '8');
  });
  await act(async () => {
    streakRowFor('Pixel Pilot')?.querySelector('.streak-save')?.click();
  });
  await waitFor(
    () =>
      !streakRowFor('Pixel Pilot')?.querySelector('.streak-form') &&
      streakTextFor('Pixel Pilot') === '6 streams in a row · best 8',
    'the edited Pixel Pilot streak',
  );
  const pixelEditCall = streakBodies.find(
    (call) => call.url === '/api/watchlist/pixelpilot/streak' && call.method === 'PATCH',
  );
  check(
    'saving a streak sends both counts and updates the row and watchlist badge',
    pixelEditCall?.body?.current === 6 &&
      pixelEditCall?.body?.best === 8 &&
      streakTextFor('Pixel Pilot') === '6 streams in a row · best 8' &&
      (container.querySelector('.streamer-row[data-login="pixelpilot"] .visit-streak')?.textContent ?? '').trim() === '6',
    JSON.stringify({
      body: pixelEditCall?.body,
      text: streakTextFor('Pixel Pilot'),
      badge: container.querySelector('.streamer-row[data-login="pixelpilot"] .visit-streak')?.textContent,
    }),
  );

  await act(async () => {
    container.querySelector('.streak-show-all')?.click();
  });
  await waitFor(() => Boolean(streakRowFor('Mossy Mic')), 'the zero-streak friend in the all-friends list');
  check(
    'Show all friends lists friends without an active streak and lets them edit',
    streakTextFor('Mossy Mic') === 'No streak yet' &&
      Boolean(streakRowFor('Mossy Mic')?.querySelector('.streak-edit')) &&
      !streakRowFor('Mossy Mic')?.querySelector('.streak-reset'),
    JSON.stringify({ mossy: streakTextFor('Mossy Mic'), rows: [...container.querySelectorAll('.streak-list li')].length }),
  );
  await act(async () => {
    streakRowFor('Mossy Mic')?.querySelector('.streak-edit')?.click();
  });
  await waitFor(() => Boolean(streakInput('Mossy Mic', 'Current')), 'the Mossy Mic streak edit form');
  await act(async () => {
    setInput(streakInput('Mossy Mic', 'Current'), '2');
    setInput(streakInput('Mossy Mic', 'Best'), '3');
  });
  await act(async () => {
    streakRowFor('Mossy Mic')?.querySelector('.streak-save')?.click();
  });
  await waitFor(
    () =>
      !streakRowFor('Mossy Mic')?.querySelector('.streak-form') &&
      streakTextFor('Mossy Mic') === '2 streams in a row · best 3',
    'the edited Mossy Mic streak',
  );
  const mossyEditCall = streakBodies.find(
    (call) => call.url === '/api/watchlist/mossy_mic/streak' && call.method === 'PATCH',
  );
  check(
    'editing a zero streak starts it at the new count and shows the badge',
    mossyEditCall?.body?.current === 2 &&
      mossyEditCall?.body?.best === 3 &&
      (container.querySelector('.streamer-row[data-login="mossy_mic"] .visit-streak')?.textContent ?? '').trim() === '2',
    JSON.stringify({
      body: mossyEditCall?.body,
      badge: container.querySelector('.streamer-row[data-login="mossy_mic"] .visit-streak')?.textContent,
    }),
  );
  await act(async () => {
    container.querySelector('.streak-show-all')?.click();
  });
  await waitFor(
    () => streakRowFor('Nova Craft') === null && streakRowFor('Pixel Pilot') !== null && streakRowFor('Mossy Mic') !== null,
    'the active streak list after editing',
  );
  await act(async () => {
    streakRowFor('Pixel Pilot').querySelector('.streak-reset').click();
  });
  await waitFor(
    () =>
      !streakRowFor('Pixel Pilot') &&
      container.querySelector('.streamer-row[data-login="pixelpilot"] .visit-streak') === null,
    'the Pixel Pilot stream streak to reset',
  );
  check(
    'Reset sets the stream streak to 0 and removes the row badge',
    apiCalls.includes('POST /api/watchlist/pixelpilot/streak/reset') &&
      streakRowFor('Pixel Pilot') === null &&
      streakRowFor('Kettle Nerd') !== null &&
      container.querySelector('.streamer-row[data-login="pixelpilot"] .visit-streak') === null,
    JSON.stringify({
      calls: apiCalls.filter((call) => call.includes('/streak/reset')),
      rows: [...container.querySelectorAll('.streak-list li')].map((row) => row.querySelector('strong')?.textContent),
    }),
  );
  await act(async () => {
    container.querySelector('.modal-close').click();
  });
  await waitFor(() => !container.querySelector('.modal'), 'the streak manager to close');

  // View preferences: the selected tab and sort order survive a fresh mount.
  const viewKey = 'hanging-out:watchlist-view:v1';
  const readSavedView = () => JSON.parse(window.localStorage.getItem(viewKey) ?? 'null');
  const mountApp = async (storedView) => {
    await act(async () => {
      root.unmount();
    });
    if (storedView !== undefined) window.localStorage.setItem(viewKey, storedView);
    root = createRoot(container);
    await act(async () => {
      root.render(React.createElement(App));
    });
  };
  const visibleRowNames = () =>
    [...container.querySelectorAll('.streamer-row .streamer-name')].map((node) =>
      (node.textContent ?? '').replace(/\s+/g, ' ').trim(),
    );

  const liveTab = [...container.querySelectorAll('.list-toolbar [role="tab"]')].find((button) =>
    button.textContent.trim().startsWith('Live now'),
  );
  const sortSelect = container.querySelector('select[aria-label="Sort watchlist"]');
  await act(async () => {
    liveTab.click();
  });
  await act(async () => {
    sortSelect.value = 'longest-live';
    sortSelect.dispatchEvent(new window.Event('change', { bubbles: true }));
  });
  const expectedLiveOrder = ['Mossy Mic', 'Nova Craft', 'Kettle Nerd', 'Luna Rae', 'Pixel Pilot'];
  await waitFor(() => {
    const activeTab = container.querySelector('.list-toolbar [role="tab"][aria-selected="true"]')?.textContent ?? '';
    const select = container.querySelector('select[aria-label="Sort watchlist"]');
    return (
      activeTab.includes('Live now') &&
      select?.value === 'longest-live' &&
      visibleRowNames().length === 5 &&
      readSavedView()?.tab === 'live' &&
      readSavedView()?.sort === 'longest-live'
    );
  }, 'the Live tab and longest-live sort to apply and save');
  const selectedView = readSavedView();
  check(
    'choosing a tab and sort saves them and updates the visible rows',
    selectedView?.tab === 'live' &&
      selectedView?.sort === 'longest-live' &&
      JSON.stringify(visibleRowNames()) === JSON.stringify(expectedLiveOrder),
    JSON.stringify({ selectedView, rows: visibleRowNames() }),
  );

  await mountApp();
  await waitFor(() => {
    const activeTab = container.querySelector('.list-toolbar [role="tab"][aria-selected="true"]')?.textContent ?? '';
    const select = container.querySelector('select[aria-label="Sort watchlist"]');
    return (
      activeTab.includes('Live now') &&
      select?.value === 'longest-live' &&
      visibleRowNames().length === 5
    );
  }, 'a fresh mount to restore the Live tab and sort');
  const restoredSort = container.querySelector('select[aria-label="Sort watchlist"]')?.value;
  check(
    'a refresh restores the selected tab and sort order',
    (container.querySelector('.list-toolbar [role="tab"][aria-selected="true"]')?.textContent ?? '').includes('Live now') &&
      restoredSort === 'longest-live' &&
      JSON.stringify(visibleRowNames()) === JSON.stringify(expectedLiveOrder),
    JSON.stringify({ restoredSort, rows: visibleRowNames() }),
  );

  const waitForDefaultView = () =>
    waitFor(() => {
      const activeTab = container.querySelector('.list-toolbar [role="tab"][aria-selected="true"]')?.textContent ?? '';
      const select = container.querySelector('select[aria-label="Sort watchlist"]');
      return (
        activeTab.startsWith('All') &&
        select?.value === 'live-first' &&
        container.querySelectorAll('.streamer-row').length === 12 &&
        readSavedView()?.tab === 'all' &&
        readSavedView()?.sort === 'live-first'
      );
    }, 'saved view values to fall back to defaults');

  await mountApp('{"tab":"deleted","sort":"random"}');
  await waitForDefaultView();
  const fallbackView = readSavedView();
  check(
    'unknown saved view values fall back to All and Live first',
    fallbackView?.tab === 'all' && fallbackView?.sort === 'live-first',
    JSON.stringify(fallbackView),
  );

  await mountApp('{not-json');
  await waitForDefaultView();
  const malformedView = readSavedView();
  check(
    'malformed saved view JSON falls back to All and Live first',
    malformedView?.tab === 'all' && malformedView?.sort === 'live-first',
    JSON.stringify(malformedView),
  );

  // Jump: hide Kettle Nerd with a search, then click that pick's jump button.
  const search = container.querySelector('input[type="search"]');
  const setValue = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  await act(async () => {
    setValue.call(search, 'zzz');
    search.dispatchEvent(new window.Event('input', { bubbles: true }));
  });
  await waitFor(() => !container.querySelector('.streamer-row[data-login="kettlenerd"]'), 'search to hide the target');
  check(
    'search hides the jump target before jumping',
    search.value === 'zzz' && !container.querySelector('.streamer-row[data-login="kettlenerd"]'),
  );

  // Give the table and row simple geometry so the jump's vertical scroll can be checked.
  // This mirrors the stacked mobile layout: the page is scrolled to the rail below the table.
  const scroller = container.querySelector('.table-scroll');
  const containerScrolls = [];
  const windowScrolls = [];
  Object.defineProperties(scroller, {
    clientHeight: { configurable: true, value: 540 },
    scrollHeight: { configurable: true, value: 1000 },
    scrollLeft: { configurable: true, value: 120 },
    scrollTop: { configurable: true, writable: true, value: 0 },
    scrollTo: {
      configurable: true,
      value: (options) => {
        containerScrolls.push(options);
      },
    },
  });
  Object.defineProperty(scroller, 'getBoundingClientRect', {
    configurable: true,
    value: () => ({ top: -332, bottom: 208, left: 0, right: 600, width: 600, height: 540 }),
  });
  const originalRowRect = window.HTMLElement.prototype.getBoundingClientRect;
  window.HTMLElement.prototype.getBoundingClientRect = function getJumpRowRect() {
    if (this.matches?.('.streamer-row[data-login="kettlenerd"]')) {
      return { top: -78, bottom: -28, left: 0, right: 1000, width: 1000, height: 50 };
    }
    return originalRowRect.call(this);
  };
  Object.defineProperty(document.documentElement, 'scrollHeight', { configurable: true, value: 2000 });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 844 });
  Object.defineProperty(window, 'scrollY', { configurable: true, value: 959 });
  window.scrollTo = (options) => {
    windowScrolls.push(options);
  };

  const jumpButton = pickRow('Kettle Nerd').querySelector(
    'button[aria-label="Show Kettle Nerd in the watchlist"]',
  );
  await act(async () => {
    jumpButton.click();
  });
  await waitFor(() => {
    const row = container.querySelector('.streamer-row[data-login="kettlenerd"]');
    return (
      row?.classList.contains('is-jump-target') &&
      document.activeElement === row &&
      search.value === '' &&
      container.querySelector('.list-toolbar [role="tab"][aria-selected="true"]')?.textContent.trim().startsWith('All')
    );
  }, 'jump to reveal and highlight Kettle Nerd');
  window.HTMLElement.prototype.getBoundingClientRect = originalRowRect;
  const jumpRow = container.querySelector('.streamer-row[data-login="kettlenerd"]');
  const jumpState = {
    highlighted: jumpRow.classList.contains('is-jump-target'),
    focused: document.activeElement === jumpRow,
    search: search.value,
    selectedTab: container.querySelector('.list-toolbar [role="tab"][aria-selected="true"]')?.textContent.trim(),
    hangoutStarted: Boolean(container.querySelector('.hangout-card')) || Boolean(hangout),
    watchRequests: apiCalls.filter((call) => /^POST \/api\/watchlist\/[^/]+\/watch$/.test(call)).length,
    containerScrolls,
    windowScrolls,
    scrollLeft: scroller.scrollLeft,
  };
  check(
    'jump clears the search, switches to All, and shows the highlighted focused row',
    jumpState.highlighted && jumpState.focused && jumpState.search === '' && jumpState.selectedTab.startsWith('All'),
    JSON.stringify(jumpState),
  );
  const jumpScroll = containerScrolls.at(-1);
  check(
    'jump scrolls the table vertically without moving it sideways',
    Boolean(jumpScroll) &&
      Math.abs(jumpScroll.top - 9) < 0.01 &&
      jumpScroll.behavior === 'smooth' &&
      containerScrolls.every((call) => !('left' in call)) &&
      jumpState.scrollLeft === 120,
    JSON.stringify({ containerScrolls, scrollLeft: jumpState.scrollLeft }),
  );
  check(
    'jump scrolls a stacked page down to the row',
    windowScrolls.length === 1 && Math.abs(windowScrolls[0].top - 475) < 0.01 && windowScrolls[0].behavior === 'smooth',
    JSON.stringify(windowScrolls),
  );
  check('jump does not start a hangout', !jumpState.hangoutStarted && jumpState.watchRequests === 0, JSON.stringify(jumpState));

  // Watch: click the Nova Craft pick body.
  const watchButton = pickRow('Nova Craft').querySelector('button[aria-label^="Watch Nova Craft:"]');
  await act(async () => {
    watchButton.click();
  });
  await waitFor(
    () =>
      container.querySelector('.streamer-row[data-login="novacraft"]')?.classList.contains('is-hangout') &&
      container.querySelectorAll('.rail-rec-row').length === 2,
    'Nova Craft to become the hangout and leave Recommended',
  );
  const watchState = {
    picks: pickRows().map((row) => row.querySelector('.rail-row-text strong')?.textContent ?? ''),
    hangoutRow: container.querySelector('.streamer-row.is-hangout')?.getAttribute('data-login') ?? null,
    hangoutCard: container.querySelector('.hangout-card')?.textContent ?? '',
    watchRequests: apiCalls.filter((call) => /^POST \/api\/watchlist\/[^/]+\/watch$/.test(call)),
    undoLabel: container.querySelector('.toast .toast-action')?.textContent?.trim() ?? '',
  };
  check(
    'clicking a Recommended pick starts watching it',
    watchState.hangoutRow === 'novacraft' &&
      watchState.hangoutCard.includes('Nova Craft') &&
      watchState.watchRequests.includes('POST /api/watchlist/novacraft/watch'),
    JSON.stringify(watchState),
  );
  check('the action message offers Undo', watchState.undoLabel === 'Undo', watchState.undoLabel);
  check(
    'the watched pick leaves Recommended',
    watchState.picks.length === 2 && !watchState.picks.includes('Nova Craft'),
    JSON.stringify(watchState.picks),
  );
  await waitFor(
    () => recapText() === '4 hangouts this week · 3 lurks · 6 friends visited.',
    'the weekly recap to update after watching Nova Craft',
  );
  check(
    'watching a new friend updates the weekly recap',
    recapText() === '4 hangouts this week · 3 lurks · 6 friends visited.',
    recapText(),
  );

  // Undo from the action message, then watch Nova Craft again to keep the later state.
  await act(async () => {
    container.querySelector('.toast .toast-action').click();
  });
  await waitFor(
    () =>
      apiCalls.includes('POST /api/undo') &&
      !container.querySelector('.hangout-card') &&
      recapText() === '3 hangouts this week · 3 lurks · 5 friends visited.',
    'Undo to restore the state before watching',
  );
  check(
    'Undo on the action message reverses the watch',
    pickRows().length === 3 &&
      container.querySelectorAll('.toast-action').length === 0 &&
      (container.querySelector('.toast-stack')?.textContent ?? '').includes('Undid: Watched Nova Craft.'),
    container.querySelector('.toast-stack')?.textContent ?? '',
  );
  await act(async () => {
    pickRow('Nova Craft').querySelector('button[aria-label^="Watch Nova Craft:"]').click();
  });
  await waitFor(
    () =>
      container.querySelector('.streamer-row[data-login="novacraft"]')?.classList.contains('is-hangout') &&
      recapText() === '4 hangouts this week · 3 lurks · 6 friends visited.',
    'Nova Craft to be watched again after undo',
  );

  // Narrow screens: Recommended moves above the main list so the tab order matches the screen.
  const setViewport = async (width, height) => {
    await act(async () => {
      window.happyDOM.setViewport({ width, height });
    });
  };
  const precedes = (first, second) =>
    Boolean(first) &&
    Boolean(second) &&
    Boolean(
      first.compareDocumentPosition(second) &
        (window.Node?.DOCUMENT_POSITION_FOLLOWING ?? 4),
    );
  const listSearch = container.querySelector('input[type="search"]');
  const listTab = container.querySelector('.list-toolbar [role="tab"]');
  const listRowButton = container.querySelector('.streamer-row .row-action');
  const sidebarButton = container.querySelector('.side-action-btn');
  const stylesSource = readFileSync(path.join(ROOT, 'src/styles.css'), 'utf8');
  const narrowMedia = `@media (max-width: ${NARROW_RAIL_MAX_WIDTH_PX}px)`;
  const narrowBlockStart = stylesSource.indexOf(`${narrowMedia} {`);
  check(
    'the narrow layout query matches the stylesheet breakpoint',
    NARROW_RAIL_QUERY === `(max-width: ${NARROW_RAIL_MAX_WIDTH_PX}px)` &&
      narrowBlockStart >= 0 &&
      stylesSource.slice(narrowBlockStart).includes('.mobile-recommend {') &&
      stylesSource.includes(`${narrowMedia}, (pointer: coarse) {`),
    JSON.stringify({ NARROW_RAIL_QUERY, narrowMedia, narrowBlockStart }),
  );
  await setViewport(390, 844);
  await waitFor(
    () =>
      Boolean(container.querySelector('.mobile-recommend .rail-recommend-card')) &&
      !container.querySelector('.right-rail .rail-recommend-card'),
    'Recommended to move above the main list on a narrow screen',
  );
  const narrowPick = container.querySelector('.mobile-recommend .rail-rec-main');
  const narrowJump = container.querySelector('.mobile-recommend .rail-rec-jump');
  const narrowRail = container.querySelector('.right-rail');
  const narrowState = {
    picks: container.querySelectorAll('.rail-rec-row').length,
    sidebarBeforePicks: precedes(sidebarButton, narrowPick),
    picksBeforeListSearch: precedes(narrowPick, listSearch) && precedes(narrowJump, listSearch),
    picksBeforeListTab: precedes(narrowPick, listTab),
    picksBeforeListRow: precedes(narrowPick, listRowButton),
    listBeforeRail: precedes(listSearch, narrowRail),
    railLabel: narrowRail?.getAttribute('aria-label') ?? '',
    railHasCard: Boolean(container.querySelector('.right-rail .rail-recommend-card')),
    mobileWrapperBeforeList: precedes(container.querySelector('.mobile-recommend'), container.querySelector('.workspace')),
  };
  check(
    'Recommended moves above the main list on narrow screens in tab order',
    narrowState.picks === 2 &&
      narrowState.sidebarBeforePicks &&
      narrowState.picksBeforeListSearch &&
      narrowState.picksBeforeListTab &&
      narrowState.picksBeforeListRow &&
      narrowState.listBeforeRail &&
      !narrowState.railHasCard &&
      narrowState.railLabel === 'Recent hangouts and watchlist summary' &&
      narrowState.mobileWrapperBeforeList,
    JSON.stringify(narrowState),
  );
  const focusedPick = container.querySelector('.mobile-recommend .rail-rec-main');
  const pickLabel = focusedPick?.getAttribute('aria-label') ?? '';
  focusedPick?.focus();
  await setViewport(1024, 768);
  await waitFor(
    () =>
      Boolean(container.querySelector('.right-rail .rail-recommend-card')) &&
      !container.querySelector('.mobile-recommend'),
    'Recommended to return to the right rail on a wide screen',
  );
  const wideRail = container.querySelector('.right-rail');
  const wideState = {
    picks: container.querySelectorAll('.rail-rec-row').length,
    railLabel: wideRail?.getAttribute('aria-label') ?? '',
    listBeforeRail: precedes(container.querySelector('input[type="search"]'), wideRail),
    focusInRail: Boolean(document.activeElement?.closest?.('.right-rail .rail-recommend-card')),
    focusLabel: document.activeElement?.getAttribute?.('aria-label') ?? '',
  };
  check(
    'wide screens keep Recommended in the right rail with the desktop layout',
    wideState.picks === 2 &&
      wideState.railLabel === 'Recommendations, recent hangouts and watchlist summary' &&
      wideState.listBeforeRail,
    JSON.stringify(wideState),
  );
  check(
    'focus follows a Recommended control across the layout breakpoint',
    focusedPick !== null &&
      pickLabel !== '' &&
      wideState.focusInRail &&
      wideState.focusLabel === pickLabel,
    JSON.stringify({ pickLabel, focusLabel: wideState.focusLabel, focusInRail: wideState.focusInRail }),
  );
  await setViewport(390, 844);
  await waitFor(
    () =>
      Boolean(container.querySelector('.mobile-recommend .rail-recommend-card')) &&
      !container.querySelector('.right-rail .rail-recommend-card'),
    'Recommended to move above the list again',
  );
  const backFocus = {
    inMobile: Boolean(document.activeElement?.closest?.('.mobile-recommend .rail-recommend-card')),
    label: document.activeElement?.getAttribute?.('aria-label') ?? '',
  };
  check(
    'focus returns to Recommended when the screen narrows again',
    backFocus.inMobile && backFocus.label === pickLabel,
    JSON.stringify({ pickLabel, ...backFocus }),
  );
  await setViewport(1024, 768);
  await waitFor(
    () =>
      Boolean(container.querySelector('.right-rail .rail-recommend-card')) &&
      !container.querySelector('.mobile-recommend'),
    'Recommended to settle back in the right rail',
  );

  // Settings: adjust the Recommended rules, check validation, then turn the card off.
  const openSettings = async () => {
    const button = container.querySelector('button[aria-label="Settings"]');
    await act(async () => {
      button.click();
    });
    await waitFor(() => container.querySelector('#settings-form'), 'Settings dialog to open');
    return container.querySelector('#settings-form');
  };
  const setInputValue = async (input, value) => {
    await act(async () => {
      setValue.call(input, value);
      input.dispatchEvent(new window.Event('input', { bubbles: true }));
    });
  };
  const clickSave = async () => {
    const save = container.querySelector('button[form="settings-form"]');
    await act(async () => {
      save.click();
    });
  };
  const recommendationFields = (form) => ({
    enabled: form.querySelector('input[name="recommendationsEnabled"]')?.checked,
    minDays: form.querySelector('input[name="recommendationMinDays"]')?.value,
    minPercent: form.querySelector('input[name="recommendationMinPercent"]')?.value,
    maxPercent: form.querySelector('input[name="recommendationMaxPercent"]')?.value,
    includeNeverVisited: form.querySelector('input[name="recommendationIncludeNeverVisited"]')?.checked,
  });

  let settingsForm = await openSettings();
  const recommendationDefaults = recommendationFields(settingsForm);
  check(
    'Settings shows Recommended controls with the current rules',
    Boolean(settingsForm.querySelector('.settings-recommend')) &&
      recommendationDefaults.enabled === true &&
      recommendationDefaults.minDays === '7' &&
      recommendationDefaults.minPercent === '80' &&
      recommendationDefaults.maxPercent === '120' &&
      recommendationDefaults.includeNeverVisited === true,
    JSON.stringify(recommendationDefaults),
  );

  await setInputValue(settingsForm.querySelector('input[name="recommendationMinDays"]'), '1');
  await setInputValue(settingsForm.querySelector('input[name="recommendationMinPercent"]'), '40');
  await setInputValue(settingsForm.querySelector('input[name="recommendationMaxPercent"]'), '110');
  await act(async () => {
    settingsForm.querySelector('input[name="recommendationIncludeNeverVisited"]').click();
  });
  const editedFields = recommendationFields(settingsForm);
  check(
    'Recommended controls accept new cutoff, window, and never-visited values',
    editedFields.minDays === '1' &&
      editedFields.minPercent === '40' &&
      editedFields.maxPercent === '110' &&
      editedFields.includeNeverVisited === false,
    JSON.stringify(editedFields),
  );
  await clickSave();
  await waitFor(
    () => !container.querySelector('#settings-form') && apiBodies.length === 1,
    'the first settings save to finish',
  );
  const firstSaved = apiBodies[0]?.body?.recommendations;
  check(
    'saving rules sends them to the account API',
    firstSaved?.enabled === true &&
      firstSaved?.minDays === 1 &&
      firstSaved?.minPercent === 40 &&
      firstSaved?.maxPercent === 110 &&
      firstSaved?.includeNeverVisited === false,
    JSON.stringify(firstSaved),
  );
  check(
    'saving settings keeps the recap range and startup fields',
    apiBodies[0]?.body?.recapRange === 'rolling' && apiBodies[0]?.body?.launchAtLogin === false,
    JSON.stringify({ recapRange: apiBodies[0]?.body?.recapRange, launchAtLogin: apiBodies[0]?.body?.launchAtLogin }),
  );
  await waitFor(() => {
    const picksNow = pickRows().map((row) => row.querySelector('.rail-row-text strong')?.textContent ?? '');
    return picksNow.length === 2 && picksNow.includes('Mossy Mic') && picksNow.includes('Luna Rae');
  }, 'Recommended to use the saved rules');
  const updatedPicks = pickRows().map((row) => row.querySelector('.rail-row-text strong')?.textContent ?? '');
  const footnoteText = (container.querySelector('.rail-recommend-card .rail-footnote')?.textContent ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  check(
    'the Recommended card follows the saved rules',
    updatedPicks.length === 2 &&
      updatedPicks.includes('Mossy Mic') &&
      updatedPicks.includes('Luna Rae') &&
      !updatedPicks.includes('Kettle Nerd') &&
      footnoteText.includes('40–110%') &&
      footnoteText.includes('last visited 1+ days ago'),
    JSON.stringify({ updatedPicks, footnoteText }),
  );

  settingsForm = await openSettings();
  const reopenedFields = recommendationFields(settingsForm);
  check(
    'Settings reopens with the saved rules',
    reopenedFields.enabled === true &&
      reopenedFields.minDays === '1' &&
      reopenedFields.minPercent === '40' &&
      reopenedFields.maxPercent === '110' &&
      reopenedFields.includeNeverVisited === false,
    JSON.stringify(reopenedFields),
  );
  await setInputValue(settingsForm.querySelector('input[name="recommendationMinPercent"]'), '150');
  await clickSave();
  await waitFor(() => settingsForm.querySelector('.form-error'), 'inline live-length validation');
  const validationError = settingsForm.querySelector('.form-error')?.textContent ?? '';
  check(
    'an invalid live-length window shows an inline error and does not save',
    validationError.includes('low end') &&
      container.querySelector('#settings-form') === settingsForm &&
      apiBodies.length === 1,
    validationError,
  );
  const minPercentInput = settingsForm.querySelector('input[name="recommendationMinPercent"]');
  const maxPercentInput = settingsForm.querySelector('input[name="recommendationMaxPercent"]');
  const ariaState = {
    minLabel: minPercentInput?.getAttribute('aria-label') ?? '',
    maxLabel: maxPercentInput?.getAttribute('aria-label') ?? '',
    invalid: minPercentInput?.getAttribute('aria-invalid') ?? '',
    describedBy: minPercentInput?.getAttribute('aria-describedby') ?? '',
    errorLinked: document.getElementById('recommend-error') === settingsForm.querySelector('.form-error'),
  };
  check(
    'Recommended percent fields name their unit and link the inline error',
    ariaState.minLabel.includes('percent of usual stream') &&
      ariaState.maxLabel.includes('percent of usual stream') &&
      ariaState.invalid === 'true' &&
      ariaState.describedBy.includes('recommend-error') &&
      ariaState.errorLinked,
    JSON.stringify(ariaState),
  );

  await setInputValue(minPercentInput, '40');
  await setInputValue(settingsForm.querySelector('input[name="recommendationMinDays"]'), '');
  await clickSave();
  await waitFor(
    () => settingsForm.querySelector('.form-error')?.textContent.includes('Visit cutoff'),
    'empty cutoff validation',
  );
  const emptyCutoffError = settingsForm.querySelector('.form-error')?.textContent ?? '';
  await setInputValue(settingsForm.querySelector('input[name="recommendationMinDays"]'), '1.5');
  await clickSave();
  await waitFor(
    () => settingsForm.querySelector('.form-error')?.textContent.includes('whole number'),
    'fractional cutoff validation',
  );
  const fractionalCutoffError = settingsForm.querySelector('.form-error')?.textContent ?? '';
  await setInputValue(settingsForm.querySelector('input[name="recommendationMinDays"]'), '1');
  await setInputValue(maxPercentInput, '301');
  await clickSave();
  await waitFor(
    () => settingsForm.querySelector('.form-error')?.textContent.includes('Live-length window'),
    'out-of-range window validation',
  );
  const outOfRangeError = settingsForm.querySelector('.form-error')?.textContent ?? '';
  check(
    'empty, fractional, and out-of-range rules show errors without saving',
    emptyCutoffError.includes('whole number') &&
      fractionalCutoffError.includes('whole number') &&
      outOfRangeError.includes('whole numbers') &&
      apiBodies.length === 1,
    JSON.stringify({ emptyCutoffError, fractionalCutoffError, outOfRangeError, saves: apiBodies.length }),
  );
  await setInputValue(maxPercentInput, '110');

  const recapChoices = [...settingsForm.querySelectorAll('.settings-recap [role="radio"]')];
  const recapState = {
    choices: recapChoices.length,
    rollingSelected: recapChoices[0]?.getAttribute('aria-checked') === 'true',
  };
  check(
    'Settings offers the rolling and calendar recap choices',
    recapState.choices === 2 && recapState.rollingSelected,
    JSON.stringify(recapState),
  );
  await act(async () => {
    recapChoices[1].click();
  });
  await act(async () => {
    settingsForm.querySelector('input[name="recommendationsEnabled"]').click();
  });
  await clickSave();
  await waitFor(
    () => !container.querySelector('#settings-form') && apiBodies.length === 2,
    'the second settings save to finish',
  );
  await waitFor(() => !container.querySelector('.rail-recommend-card'), 'Recommended card to hide');
  await waitFor(
    () => container.querySelector('.rail-recap-note')?.textContent === 'Counts this calendar week (from Monday).',
    'the recap note to show the calendar week',
  );
  const secondSaved = apiBodies[1]?.body?.recommendations;
  const hideState = {
    saved: secondSaved,
    cardGone: !container.querySelector('.rail-recommend-card'),
    recentHangouts: Boolean(container.querySelector('.rail-card[aria-label="Recent hangouts"]')),
    watchlistVisible: Boolean(container.querySelector('.streamer-row[data-login="mossy_mic"]')),
    recapStillVisible: recapText() === '4 hangouts this week · 3 lurks · 6 friends visited.',
    recapNote: container.querySelector('.rail-recap-note')?.textContent ?? '',
    recapTips: [...container.querySelectorAll('.rail-wrap-tip')].map((item) => item.getAttribute('title') ?? ''),
    savedRecapRange: apiBodies[1]?.body?.recapRange,
    calendarFetchAfterSave:
      apiCalls.lastIndexOf('GET /api/watchlist') > apiCalls.lastIndexOf('PATCH /api/me'),
  };
  check(
    'turning the card off saves and hides only Recommended',
    secondSaved?.enabled === false &&
      secondSaved?.minDays === 1 &&
      secondSaved?.minPercent === 40 &&
      secondSaved?.maxPercent === 110 &&
      secondSaved?.includeNeverVisited === false &&
      hideState.cardGone &&
      hideState.recentHangouts &&
      hideState.watchlistVisible &&
      hideState.recapStillVisible,
    JSON.stringify(hideState),
  );
  check(
    'choosing the calendar week saves and updates the recap note and hover text',
    hideState.savedRecapRange === 'calendar' &&
      hideState.recapNote === 'Counts this calendar week (from Monday).' &&
      hideState.recapTips.length === 2 &&
      hideState.recapTips.every(
        (title) => title.includes('this calendar week (from Monday)') && !title.includes('last 7 days'),
      ) &&
      hideState.calendarFetchAfterSave,
    JSON.stringify(hideState),
  );

  check('no page errors occurred', pageError === '', pageError);
} catch (error) {
  failures.push('Recommended row actions check');
  console.log(`FAIL Recommended row actions check — ${String(error?.message || error).split('\n')[0]}`);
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
  console.log(`\n${failures.length} Recommended row action check(s) failed.`);
  process.exit(1);
}
console.log(`All ${passed} Recommended row action checks passed.`);
process.exit(0);
