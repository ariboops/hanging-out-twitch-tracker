// Offline check for the real Twitch live-sync path and stream streaks.
// Twitch's token and Helix endpoints are replaced with an in-process fake, so the
// real server routes and syncRealChannels run without network access.
// Run: npm run test:sync-streaks
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.TWITCH_CLIENT_ID = 'sync-test-client-id';
process.env.TWITCH_CLIENT_SECRET = 'sync-test-client-secret';
// Keep the EventSub WebSocket client out of the way; the test drives live state through /api/sync.
process.env.HANGING_OUT_DISABLE_EVENTSUB = '1';

const { startServer } = await import('../server/app.mjs');

const originalFetch = globalThis.fetch.bind(globalThis);
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ho-sync-streak-test-'));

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

// ---------- Fake Twitch ----------
const twitchAccount = { id: 'tw-100', login: 'sync_tester', display_name: 'Sync Tester' };
const profiles = [
  { id: 'tw-1', login: 'cozy_one', display_name: 'Cozy One', profile_image_url: 'https://static.example.test/cozy.png' },
  { id: 'tw-2', login: 'luna_fan', display_name: 'Luna Fan', profile_image_url: 'https://static.example.test/luna.png' },
  twitchAccount,
];
const followCozy = { broadcaster_id: 'tw-1', broadcaster_login: 'cozy_one', broadcaster_name: 'Cozy One' };
const streamOneStartedAt = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString();
const streamTwoStartedAt = new Date(Date.now() - 60 * 60 * 1000).toISOString();
const streamThreeStartedAt = new Date(Date.now() - 10 * 60 * 1000).toISOString();
const liveByLogin = new Map();
function setStreams(startedAt, logins) {
  liveByLogin.clear();
  for (const login of logins) {
    const profile = profiles.find((entry) => entry.login === login);
    liveByLogin.set(login, {
      id: `stream-${login}-${startedAt}`,
      user_id: profile.id,
      user_login: profile.login,
      user_name: profile.display_name,
      game_name: 'Testing',
      title: `${profile.display_name} live`,
      viewer_count: 10,
      started_at: startedAt,
    });
  }
}
const streamCalls = [];

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function mockTwitch(input, init = {}) {
  const url = input instanceof URL ? input : new URL(typeof input === 'string' ? input : input.url);
  const method = String(init.method || 'GET').toUpperCase();

  if (url.hostname === 'id.twitch.tv' && url.pathname === '/oauth2/token' && method === 'POST') {
    const grantType = new URLSearchParams(String(init.body || '')).get('grant_type');
    const accessToken = grantType === 'authorization_code' ? 'mock-user-token' : 'mock-app-token';
    return jsonResponse({ access_token: accessToken, expires_in: 3600, token_type: 'bearer' });
  }

  if (url.hostname === 'api.twitch.tv') {
    const headers = new Headers(init.headers || {});
    const auth = headers.get('authorization');
    const isUser = auth === 'Bearer mock-user-token';
    if (auth !== 'Bearer mock-app-token' && !isUser) {
      return jsonResponse({ error: 'Unauthorized', status: 401, message: 'Invalid OAuth token' }, 401);
    }
    if (url.pathname === '/helix/users') {
      const logins = url.searchParams.getAll('login');
      if (logins.length === 0) return jsonResponse({ data: isUser ? [twitchAccount] : [] });
      return jsonResponse({ data: profiles.filter((profile) => logins.includes(profile.login)) });
    }
    if (url.pathname === '/helix/channels/followed') {
      if (!isUser) return jsonResponse({ error: 'Unauthorized' }, 401);
      if (url.searchParams.get('user_id') !== twitchAccount.id) return jsonResponse({ error: 'Bad Request' }, 400);
      return jsonResponse({ data: [followCozy], pagination: {} });
    }
    if (url.pathname === '/helix/streams/followed') {
      if (!isUser) return jsonResponse({ error: 'Unauthorized' }, 401);
      return jsonResponse({ error: 'Internal Server Error', status: 500, message: 'followed streams unavailable' }, 500);
    }
    if (url.pathname === '/helix/streams') {
      const logins = url.searchParams.getAll('user_login');
      streamCalls.push(logins);
      const data = [];
      for (const login of logins) {
        const stream = liveByLogin.get(login);
        if (stream) data.push(stream);
      }
      return jsonResponse({ data, pagination: {} });
    }
    if (url.pathname === '/helix/videos') {
      return jsonResponse({ data: [] });
    }
    return jsonResponse({ status: 404, message: 'Not Found' }, 404);
  }

  return originalFetch(input, init);
}

globalThis.fetch = mockTwitch;

// ---------- HTTP helpers (use the real fetch, so these hit the real app server) ----------
let cookie = '';
async function appRequest(base, pathname, { method = 'GET', body, redirect = 'follow' } = {}) {
  const response = await originalFetch(`${base}${pathname}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(cookie ? { cookie } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect,
  });
  for (const entry of response.headers.getSetCookie?.() || []) {
    const pair = entry.split(';')[0];
    if (pair.startsWith('ho_session=')) cookie = pair;
  }
  const type = response.headers.get('content-type') || '';
  const data = type.includes('json') ? await response.json() : await response.text();
  return { status: response.status, data, location: response.headers.get('location') || '' };
}

let handle = null;
try {
  handle = await startServer({ dev: false, port: 0, host: '127.0.0.1', dataDir });
  const base = handle.url;

  let res = await appRequest(base, '/api/meta');
  check(
    'the server runs in Twitch mode with the fake Twitch API',
    res.status === 200 && res.data.mode === 'twitch' && res.data.twitchConfigured === true,
    JSON.stringify(res.data),
  );

  res = await appRequest(base, '/api/auth/register', {
    method: 'POST',
    body: { username: 'sync_tester', displayName: 'Sync Tester', password: 'super-secret-123', avatarSeed: 1 },
  });
  check('an account can register for the Twitch sync test', res.status === 201 && cookie.length > 0, `status ${res.status}`);

  // Both friends are live on stream 1 when they are added.
  setStreams(streamOneStartedAt, ['cozy_one', 'luna_fan']);
  res = await appRequest(base, '/api/watchlist', { method: 'POST', body: { channel: 'cozy_one' } });
  check(
    'adding a live Twitch channel marks it live with its stream start time',
    res.status === 201 && res.data.streamer.isLive === true && res.data.streamer.liveStartedAt === streamOneStartedAt,
    JSON.stringify({ status: res.status, streamer: res.data.streamer }),
  );
  res = await appRequest(base, '/api/watchlist', { method: 'POST', body: { channel: 'luna_fan' } });
  check(
    'the second live Twitch channel is added live',
    res.status === 201 && res.data.streamer.isLive === true && res.data.streamer.liveStartedAt === streamOneStartedAt,
    JSON.stringify({ status: res.status, streamer: res.data.streamer }),
  );

  // Watch both friends during stream 1, so both start with a 1-stream streak.
  res = await appRequest(base, '/api/watchlist/cozy_one/watch', { method: 'POST' });
  check(
    'Watch during a live Twitch stream gives Cozy One a streak of 1',
    res.status === 200 && res.data.streamer.streamStreak === 1 && res.data.streamer.streamStreakBest === 1,
    JSON.stringify(res.data.streamer),
  );
  res = await appRequest(base, '/api/watchlist/luna_fan/watch', { method: 'POST' });
  check(
    'Watch during a live Twitch stream gives Luna Fan a streak of 1',
    res.status === 200 && res.data.streamer.streamStreak === 1 && res.data.streamer.streamStreakBest === 1,
    JSON.stringify(res.data.streamer),
  );

  // Stream 1 ends. Both streams were watched, so both streaks stay.
  setStreams(streamOneStartedAt, []);
  res = await appRequest(base, '/api/sync', { method: 'POST' });
  const afterWatchedEnd = (login) => res.data.streamers.find((streamer) => streamer.login === login);
  check(
    'a real Twitch sync that ends a watched stream keeps the streak and the best run',
    res.status === 200 &&
      afterWatchedEnd('cozy_one')?.isLive === false &&
      afterWatchedEnd('cozy_one')?.streamStreak === 1 &&
      afterWatchedEnd('cozy_one')?.streamStreakBest === 1 &&
      afterWatchedEnd('luna_fan')?.isLive === false &&
      afterWatchedEnd('luna_fan')?.streamStreak === 1 &&
      afterWatchedEnd('luna_fan')?.streamStreakBest === 1,
    JSON.stringify(res.data.streamers.map((streamer) => [streamer.login, streamer.isLive, streamer.streamStreak, streamer.streamStreakBest])),
  );

  // Stream 2 starts for both. Watch Cozy One on stream 2, but not Luna Fan.
  setStreams(streamTwoStartedAt, ['cozy_one', 'luna_fan']);
  res = await appRequest(base, '/api/sync', { method: 'POST' });
  const afterStreamTwoStart = (login) => res.data.streamers.find((streamer) => streamer.login === login);
  check(
    'a real Twitch sync marks both channels live on the new stream',
    res.status === 200 &&
      afterStreamTwoStart('cozy_one')?.isLive === true &&
      afterStreamTwoStart('cozy_one')?.liveStartedAt === streamTwoStartedAt &&
      afterStreamTwoStart('luna_fan')?.isLive === true &&
      afterStreamTwoStart('luna_fan')?.liveStartedAt === streamTwoStartedAt,
    JSON.stringify(res.data.streamers.map((streamer) => [streamer.login, streamer.isLive, streamer.liveStartedAt])),
  );
  check(
    'the live check calls come from the real sync with both watched logins',
    streamCalls.length >= 3 && streamCalls.at(-1).slice().sort().join(',') === 'cozy_one,luna_fan',
    JSON.stringify(streamCalls),
  );
  res = await appRequest(base, '/api/watchlist/cozy_one/watch', { method: 'POST' });
  check(
    'Watch on the second live stream gives Cozy One a streak of 2 with best 2',
    res.status === 200 && res.data.streamer.streamStreak === 2 && res.data.streamer.streamStreakBest === 2,
    JSON.stringify(res.data.streamer),
  );

  // Stream 2 ends. Cozy One watched it, so the streak stays. Luna Fan did not watch it, so the streak resets.
  setStreams(streamTwoStartedAt, []);
  res = await appRequest(base, '/api/sync', { method: 'POST' });
  const afterSecondEnd = (login) => res.data.streamers.find((streamer) => streamer.login === login);
  check(
    'a real Twitch sync that ends a watched stream keeps its streak and best run',
    res.status === 200 &&
      afterSecondEnd('cozy_one')?.isLive === false &&
      afterSecondEnd('cozy_one')?.streamStreak === 2 &&
      afterSecondEnd('cozy_one')?.streamStreakBest === 2,
    JSON.stringify({ status: res.status, streamers: res.data.streamers.map((streamer) => [streamer.login, streamer.isLive, streamer.streamStreak, streamer.streamStreakBest]) }),
  );
  check(
    'a real Twitch sync that ends an unwatched stream resets that streak to 0 and keeps the best run',
    res.status === 200 &&
      afterSecondEnd('luna_fan')?.isLive === false &&
      afterSecondEnd('luna_fan')?.streamStreak === 0 &&
      afterSecondEnd('luna_fan')?.streamStreakBest === 1,
    JSON.stringify({ status: res.status, streamers: res.data.streamers.map((streamer) => [streamer.login, streamer.isLive, streamer.streamStreak, streamer.streamStreakBest]) }),
  );
  const storedAccount = handle.store.data.users.find((user) => user.username === 'sync_tester');
  const storedStreak = (login) => storedAccount?.watchlist.find((item) => item.login === login)?.streamStreak;
  check(
    'the saved streaks match the sync result: watched stream kept, unwatched stream reset',
    storedStreak('cozy_one')?.current === 2 &&
      storedStreak('cozy_one')?.best === 2 &&
      storedStreak('cozy_one')?.lastStreamAt === streamTwoStartedAt &&
      storedStreak('luna_fan')?.current === 0 &&
      storedStreak('luna_fan')?.best === 1 &&
      storedStreak('luna_fan')?.lastStreamAt === streamTwoStartedAt,
    JSON.stringify({ cozy_one: storedStreak('cozy_one'), luna_fan: storedStreak('luna_fan') }),
  );

  // A third stream starts for Cozy One, which the first account has not watched yet.
  const cookieA = cookie;
  setStreams(streamThreeStartedAt, ['cozy_one']);
  res = await appRequest(base, '/api/sync', { method: 'POST' });
  const cozyOnStreamThree = res.data.streamers?.find((streamer) => streamer.login === 'cozy_one');
  check(
    'a new live stream starts for Cozy One before the import check',
    res.status === 200 && cozyOnStreamThree?.isLive === true && cozyOnStreamThree?.liveStartedAt === streamThreeStartedAt,
    JSON.stringify(cozyOnStreamThree),
  );

  // A second account imports its Twitch follows while the followed-streams call is broken.
  cookie = '';
  res = await appRequest(base, '/api/auth/register', {
    method: 'POST',
    body: { username: 'import_tester', displayName: 'Import Tester', password: 'super-secret-123', avatarSeed: 2 },
  });
  check('a second account registers for the import check', res.status === 201 && cookie.length > 0, `status ${res.status}`);
  res = await appRequest(base, '/api/twitch/import/start', { redirect: 'manual' });
  const importState = new URL(res.location || 'https://invalid.test').searchParams.get('state') || '';
  check('the second account starts a Twitch follow import', res.status === 302 && importState.length >= 20, res.location);
  res = await appRequest(
    base,
    `/api/twitch/import/callback?code=mock-auth-code&state=${encodeURIComponent(importState)}`,
    { redirect: 'manual' },
  );
  const importUrl = new URL(res.location || 'https://invalid.test');
  check(
    'the import still completes when followed live streams cannot be loaded',
    res.status === 302 && importUrl.searchParams.get('import') === 'ok' && importUrl.searchParams.get('added') === '1',
    res.location,
  );
  cookie = cookieA;
  res = await appRequest(base, '/api/watchlist');
  const cozyAfterFailedImport = res.data.streamers?.find((streamer) => streamer.login === 'cozy_one');
  check(
    'a failed followed-streams lookup keeps cached live channels live and keeps the streak',
    res.status === 200 &&
      cozyAfterFailedImport?.isLive === true &&
      cozyAfterFailedImport?.liveStartedAt === streamThreeStartedAt &&
      cozyAfterFailedImport?.streamStreak === 2 &&
      cozyAfterFailedImport?.streamStreakBest === 2,
    JSON.stringify({ streamer: cozyAfterFailedImport, channel: handle.store.data.channels.cozy_one }),
  );
  const storedImportCozy = handle.store.data.users
    .find((user) => user.username === 'import_tester')
    ?.watchlist.find((item) => item.login === 'cozy_one');
  check(
    'the second account imported the friend whose cached channel stayed live',
    Boolean(storedImportCozy),
    JSON.stringify(storedImportCozy),
  );

  // ---------- Backup export and restore keep stream streaks ----------
  cookie = cookieA;
  res = await appRequest(base, '/api/watchlist/export');
  const exported = res.data;
  const exportedCozy = exported.streamers?.find((streamer) => streamer.login === 'cozy_one');
  const exportedLuna = exported.streamers?.find((streamer) => streamer.login === 'luna_fan');
  check(
    'watchlist export includes each friend\'s current and best streak with its stream time',
    res.status === 200 &&
      exportedCozy?.streamStreak?.current === 2 &&
      exportedCozy?.streamStreak?.best === 2 &&
      exportedCozy?.streamStreak?.lastStreamAt === streamTwoStartedAt &&
      exportedLuna?.streamStreak?.current === 0 &&
      exportedLuna?.streamStreak?.best === 1 &&
      exportedLuna?.streamStreak?.lastStreamAt === streamTwoStartedAt,
    JSON.stringify(exported.streamers),
  );

  // A third account stands in for a new computer and restores the backup file.
  cookie = '';
  res = await appRequest(base, '/api/auth/register', {
    method: 'POST',
    body: { username: 'restore_tester', displayName: 'Restore Tester', password: 'super-secret-123', avatarSeed: 3 },
  });
  check('a third account registers for the restore check', res.status === 201 && cookie.length > 0, `status ${res.status}`);
  res = await appRequest(base, '/api/watchlist/restore', { method: 'POST', body: { streamers: exported.streamers } });
  const restoredCozy = res.data.streamers?.find((streamer) => streamer.login === 'cozy_one');
  const restoredLuna = res.data.streamers?.find((streamer) => streamer.login === 'luna_fan');
  check(
    'restoring a backup on a new account keeps each current and best streak',
    res.status === 200 &&
      res.data.added?.length === 2 &&
      restoredCozy?.streamStreak === 2 &&
      restoredCozy?.streamStreakBest === 2 &&
      restoredLuna?.streamStreak === 0 &&
      restoredLuna?.streamStreakBest === 1,
    JSON.stringify(res.data.streamers),
  );
  const restoredAccount = handle.store.data.users.find((user) => user.username === 'restore_tester');
  const restoredStreak = (login) => restoredAccount?.watchlist.find((item) => item.login === login)?.streamStreak;
  check(
    'restored streaks keep their last stream time for later auto-reset checks',
    restoredStreak('cozy_one')?.lastStreamAt === streamTwoStartedAt &&
      restoredStreak('luna_fan')?.lastStreamAt === streamTwoStartedAt,
    JSON.stringify({ cozy_one: restoredStreak('cozy_one'), luna_fan: restoredStreak('luna_fan') }),
  );

  // An older backup with no streak field, or a broken streak value, must keep the streaks already on the watchlist.
  res = await appRequest(base, '/api/watchlist/restore', {
    method: 'POST',
    body: {
      streamers: [
        { login: 'cozy_one', favorite: true },
        { login: 'luna_fan', favorite: false, streamStreak: {} },
      ],
    },
  });
  const afterOldBackup = (login) => res.data.streamers?.find((streamer) => streamer.login === login);
  check(
    'a backup without a usable stream streak keeps existing streaks when it updates a friend',
    res.status === 200 &&
      res.data.updated?.includes('cozy_one') &&
      res.data.skipped === 1 &&
      afterOldBackup('cozy_one')?.favorite === true &&
      afterOldBackup('cozy_one')?.streamStreak === 2 &&
      afterOldBackup('cozy_one')?.streamStreakBest === 2 &&
      afterOldBackup('luna_fan')?.streamStreak === 0 &&
      afterOldBackup('luna_fan')?.streamStreakBest === 1,
    JSON.stringify({ updated: res.data.updated, skipped: res.data.skipped, streamers: res.data.streamers }),
  );

  // A newer backup updates the streak of a friend who is already on the watchlist.
  res = await appRequest(base, '/api/watchlist/restore', {
    method: 'POST',
    body: {
      streamers: [
        { login: 'cozy_one', favorite: true, streamStreak: { current: 1, best: 4, lastStreamAt: streamOneStartedAt } },
      ],
    },
  });
  const updatedCozy = res.data.streamers?.find((streamer) => streamer.login === 'cozy_one');
  check(
    'restoring a backup updates the streak of a friend already on the watchlist',
    res.status === 200 &&
      res.data.updated?.includes('cozy_one') &&
      updatedCozy?.streamStreak === 1 &&
      updatedCozy?.streamStreakBest === 4 &&
      restoredStreak('cozy_one')?.lastStreamAt === streamOneStartedAt,
    JSON.stringify({ updated: res.data.updated, streamer: updatedCozy, stored: restoredStreak('cozy_one') }),
  );
  res = await appRequest(base, '/api/undo', { method: 'POST' });
  const undoneCozy = res.data.streamers?.find((streamer) => streamer.login === 'cozy_one');
  check(
    'undo after a restore brings back the earlier streak',
    res.status === 200 &&
      res.data.undoneLabel === 'Restored 1 channel' &&
      undoneCozy?.streamStreak === 2 &&
      undoneCozy?.streamStreakBest === 2 &&
      restoredStreak('cozy_one')?.lastStreamAt === streamTwoStartedAt,
    JSON.stringify({ label: res.data.undoneLabel, streamer: undoneCozy, stored: restoredStreak('cozy_one') }),
  );

  // ---------- Undo stack ----------
  let lastUndo = null;
  for (let step = 1; step <= 11; step += 1) {
    res = await appRequest(base, '/api/watchlist/cozy_one', {
      method: 'PATCH',
      body: { nickname: `Undo step ${step}` },
    });
    lastUndo = res.data;
  }
  check(
    'the 11th change leaves the latest step ready to undo',
    res.status === 200 && lastUndo.undo?.label === 'Changed nickname for Undo step 10',
    JSON.stringify(lastUndo.undo),
  );
  const undoLables = [];
  const undoStatuses = [];
  for (let step = 0; step < 10; step += 1) {
    res = await appRequest(base, '/api/undo', { method: 'POST' });
    undoStatuses.push(res.status);
    undoLables.push(res.data.undoneLabel);
    lastUndo = res.data;
  }
  check(
    'undo keeps 10 steps and drops older ones',
    undoStatuses.every((status) => status === 200) &&
      undoLables[0] === 'Changed nickname for Undo step 10' &&
      undoLables[9] === 'Changed nickname for Undo step 1' &&
      lastUndo.streamers?.find((streamer) => streamer.login === 'cozy_one')?.nickname === 'Undo step 1' &&
      lastUndo.undo === null,
    JSON.stringify({
      undoStatuses,
      undoLables,
      nickname: lastUndo.streamers?.find((streamer) => streamer.login === 'cozy_one')?.nickname,
      undo: lastUndo.undo,
    }),
  );
  res = await appRequest(base, '/api/undo', { method: 'POST' });
  check('an 11th undo is rejected after the 10-step limit', res.status === 410, `status ${res.status}`);

  // ---------- Channels added before Twitch keys switch to real live data ----------
  await handle.close();
  handle = null;
  const switchDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ho-demo-switch-test-'));
  let switchHandle = null;
  try {
    delete process.env.TWITCH_CLIENT_ID;
    delete process.env.TWITCH_CLIENT_SECRET;
    cookie = '';
    switchHandle = await startServer({ dev: false, port: 0, host: '127.0.0.1', dataDir: switchDir });
    const demoBase = switchHandle.url;
    res = await appRequest(demoBase, '/api/meta');
    check(
      'a server without Twitch keys starts in demo mode',
      res.status === 200 && res.data.mode === 'demo',
      JSON.stringify(res.data),
    );
    res = await appRequest(demoBase, '/api/auth/register', {
      method: 'POST',
      body: { username: 'late_keys', displayName: 'Late Keys', password: 'super-secret-123', avatarSeed: 1 },
    });
    check('a real account can register before Twitch keys are added', res.status === 201 && cookie.length > 0, `status ${res.status}`);
    res = await appRequest(demoBase, '/api/watchlist', { method: 'POST', body: { channel: 'cozy_one' } });
    check(
      'a channel added without Twitch keys is stored as a demo placeholder',
      res.status === 201 && switchHandle.store.data.channels.cozy_one?.isDemo === true,
      JSON.stringify({ status: res.status, channel: switchHandle.store.data.channels.cozy_one }),
    );
    res = await appRequest(demoBase, '/api/auth/demo', { method: 'POST' });
    const demoCookie = cookie;
    check('the demo account can sign in while in demo mode', res.status === 200 && demoCookie.startsWith('ho_session='), `status ${res.status}`);
    await switchHandle.close();
    switchHandle = null;

    process.env.TWITCH_CLIENT_ID = 'sync-test-client-id';
    process.env.TWITCH_CLIENT_SECRET = 'sync-test-client-secret';
    cookie = '';
    switchHandle = await startServer({ dev: false, port: 0, host: '127.0.0.1', dataDir: switchDir });
    const realBase = switchHandle.url;
    res = await appRequest(realBase, '/api/meta');
    check(
      'the same data folder starts in Twitch mode after keys are added',
      res.status === 200 && res.data.mode === 'twitch' && res.data.twitchConfigured === true,
      JSON.stringify(res.data),
    );
    cookie = demoCookie;
    res = await appRequest(realBase, '/api/watchlist');
    check('a demo account session is signed out when Twitch keys are added', res.status === 401, `status ${res.status}`);
    cookie = '';
    res = await appRequest(realBase, '/api/auth/login', {
      method: 'POST',
      body: { username: 'late_keys', password: 'super-secret-123' },
    });
    check('a real account can sign in to the Twitch-mode server', res.status === 200 && cookie.length > 0, `status ${res.status}`);

    setStreams(streamThreeStartedAt, ['cozy_one']);
    res = await appRequest(realBase, '/api/sync', { method: 'POST' });
    const upgraded = res.data.streamers?.find((streamer) => streamer.login === 'cozy_one');
    const upgradedChannel = switchHandle.store.data.channels.cozy_one;
    check(
      'a channel added in demo mode shows real Twitch live data after keys are added',
      res.status === 200 &&
        upgraded?.isLive === true &&
        upgraded?.liveStartedAt === streamThreeStartedAt &&
        upgradedChannel?.isDemo === false &&
        upgradedChannel?.twitchId === 'tw-1' &&
        upgradedChannel?.displayName === 'Cozy One',
      JSON.stringify({ status: res.status, streamer: upgraded, channel: upgradedChannel }),
    );
  } finally {
    if (switchHandle) await switchHandle.close();
    fs.rmSync(switchDir, { recursive: true, force: true });
  }
} catch (error) {
  failures.push(`unexpected error: ${error.stack || error.message}`);
  console.error('Unexpected test error:', error);
} finally {
  globalThis.fetch = originalFetch;
  if (handle) {
    try {
      await handle.close();
    } catch {
      // The test result is already recorded.
    }
  }
  fs.rmSync(dataDir, { recursive: true, force: true });
}

console.log(failures.length === 0 ? `\nAll ${passed} Twitch sync streak checks passed.` : `\n${failures.length} check(s) failed, ${passed} passed.`);
process.exit(failures.length === 0 ? 0 : 1);
