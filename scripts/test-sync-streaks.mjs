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
const profiles = [
  { id: 'tw-1', login: 'cozy_one', display_name: 'Cozy One', profile_image_url: 'https://static.example.test/cozy.png' },
  { id: 'tw-2', login: 'luna_fan', display_name: 'Luna Fan', profile_image_url: 'https://static.example.test/luna.png' },
];
const streamOneStartedAt = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString();
const streamTwoStartedAt = new Date(Date.now() - 60 * 60 * 1000).toISOString();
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
    return jsonResponse({ access_token: 'mock-app-token', expires_in: 3600, token_type: 'bearer' });
  }

  if (url.hostname === 'api.twitch.tv') {
    const headers = new Headers(init.headers || {});
    if (headers.get('authorization') !== 'Bearer mock-app-token') {
      return jsonResponse({ error: 'Unauthorized', status: 401, message: 'Invalid OAuth token' }, 401);
    }
    if (url.pathname === '/helix/users') {
      const logins = url.searchParams.getAll('login');
      return jsonResponse({ data: profiles.filter((profile) => logins.includes(profile.login)) });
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
async function appRequest(base, pathname, { method = 'GET', body } = {}) {
  const response = await originalFetch(`${base}${pathname}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(cookie ? { cookie } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  for (const entry of response.headers.getSetCookie?.() || []) {
    const pair = entry.split(';')[0];
    if (pair.startsWith('ho_session=')) cookie = pair;
  }
  const type = response.headers.get('content-type') || '';
  const data = type.includes('json') ? await response.json() : await response.text();
  return { status: response.status, data };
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
