// End-to-end Twitch following-list import test for the desktop server mode.
// Twitch's OAuth and Helix endpoints are replaced with an in-process fake so the
// real server routes, redirects, state checks, pagination and import logic run.
//
// Run: npm run test:import
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { findFreeTestPort } from './test-port.mjs';

const require = createRequire(import.meta.url);
const defaultDesktopConfig = require('../shared/desktop-config.cjs');
const isolatedDesktopPort = await findFreeTestPort();
process.env.HANGING_OUT_TEST_DESKTOP_PORT = String(isolatedDesktopPort);
delete require.cache[require.resolve('../shared/desktop-config.cjs')];
const {
  DESKTOP_PORT,
  DESKTOP_HOST,
  DESKTOP_ORIGIN,
  DESKTOP_CALLBACK_URL,
} = require('../shared/desktop-config.cjs');

process.env.TWITCH_CLIENT_ID = 'desktop-test-client-id';
process.env.TWITCH_CLIENT_SECRET = 'desktop-test-client-secret';
// The desktop app must ignore this web setting for its callback address.
process.env.PUBLIC_URL = 'https://web.example.test';
// Tests use a mocked fetch, so keep the EventSub WebSocket client out of the way.
process.env.HANGING_OUT_DISABLE_EVENTSUB = '1';
// Keep update checks on a mock feed instead of the real release feed.
process.env.UPDATE_FEED_URL = 'https://updates.example.test/latest.json';

const { startServer } = await import('../server/app.mjs');
const { makeAvatar } = await import('../shared/avatars.mjs');
const appVersion = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

const originalFetch = globalThis.fetch.bind(globalThis);
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ho-desktop-import-test-'));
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

// ---------- Fake Twitch ----------
const twitchAccount = {
  id: 'tw-100',
  login: 'desk_tester',
  display_name: 'Desk Tester',
  profile_image_url: 'https://static.example.test/desk.png',
};
const profiles = [
  { id: 'tw-201', login: 'cozy_one', display_name: 'Cozy One', profile_image_url: 'https://static.example.test/cozy.png' },
  { id: 'tw-202', login: 'luna_fan', display_name: 'Luna Fan', profile_image_url: 'https://static.example.test/luna.png' },
  { id: 'tw-203', login: 'night_owl', display_name: 'Night Owl' },
  { id: 'tw-204', login: 'no_pic_add', display_name: 'No Pic Add' },
  { id: 'tw-205', login: 'no_pic_paste', display_name: 'No Pic Paste' },
];
const followCozy = { broadcaster_id: 'tw-201', broadcaster_login: 'cozy_one', broadcaster_name: 'cozy_one', followed_at: '2026-01-01T00:00:00Z' };
const followLuna = { broadcaster_id: 'tw-202', broadcaster_login: 'luna_fan', broadcaster_name: 'luna_fan', followed_at: '2026-01-02T00:00:00Z' };
const followNight = { broadcaster_id: 'tw-203', broadcaster_login: 'night_owl', broadcaster_name: 'night_owl', followed_at: '2026-01-03T00:00:00Z' };
const followNoLogin = { broadcaster_id: 'tw-299', broadcaster_name: 'No Login', followed_at: '2026-01-04T00:00:00Z' };
const liveStartedAt = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
const liveStream = {
  id: 'stream-1',
  user_id: 'tw-201',
  user_login: 'cozy_one',
  user_name: 'Cozy One',
  game_name: 'Minecraft',
  title: 'Cozy test stream',
  viewer_count: 321,
  started_at: liveStartedAt,
};
// A live stream for a channel with no archive videos, to learn a usual start time from live sessions.
const noPicStartedAt = '2026-12-20T17:30:00Z';
const noPicLiveStream = {
  id: 'stream-2',
  user_id: 'tw-204',
  user_login: 'no_pic_add',
  user_name: 'No Pic Add',
  game_name: 'Testing',
  title: 'No archive test',
  viewer_count: 5,
  started_at: noPicStartedAt,
};
const archiveVideos = {
  'tw-201': [
    { duration: '2h0m0s', created_at: '2026-12-20T19:00:00Z' },
    { duration: '4h0m0s', created_at: '2026-12-22T19:00:00Z' },
  ],
  'tw-202': [
    { duration: '1h0m0s', created_at: '2026-12-18T15:10:00Z' },
    { duration: '2h0m0s', created_at: '2026-12-20T15:00:00Z' },
    { duration: '3h0m0s', created_at: '2026-12-22T15:20:00Z' },
  ],
  // Two streams either side of midnight UTC average to minute 0.
  'tw-203': [
    { duration: '30m0s', created_at: '2026-12-19T23:50:00Z' },
    { duration: '1h30m0s', created_at: '2026-12-21T00:10:00Z' },
  ],
};
const twitchCalls = [];
const updateFeedCalls = [];

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function mockTwitch(input, init = {}) {
  const url = input instanceof URL ? input : new URL(typeof input === 'string' ? input : input.url);
  const method = String(init.method || 'GET').toUpperCase();
  const headers = new Headers(init.headers || {});
  const auth = headers.get('authorization') || '';

  if (url.hostname === 'id.twitch.tv') {
    if (url.pathname === '/oauth2/token' && method === 'POST') {
      if (url.searchParams.get('grant_type') === 'client_credentials') {
        const validApp =
          url.searchParams.get('client_id') === process.env.TWITCH_CLIENT_ID &&
          url.searchParams.get('client_secret') === process.env.TWITCH_CLIENT_SECRET;
        twitchCalls.push({ kind: 'app-token', valid: validApp });
        if (!validApp) return jsonResponse({ error: 'invalid_client' }, 400);
        return jsonResponse({ access_token: 'mock-app-token', expires_in: 3600, token_type: 'bearer' });
      }
      const body = new URLSearchParams(String(init.body || ''));
      twitchCalls.push({
        kind: 'exchange-code',
        grantType: body.get('grant_type'),
        code: body.get('code'),
        redirectUri: body.get('redirect_uri'),
        clientId: body.get('client_id'),
        clientSecret: body.get('client_secret'),
      });
      if (body.get('grant_type') !== 'authorization_code' || body.get('code') !== 'mock-auth-code') {
        return jsonResponse({ status: 400, message: 'invalid authorization code' }, 400);
      }
      return jsonResponse({
        access_token: 'mock-user-token',
        refresh_token: 'mock-refresh-token',
        expires_in: 3600,
        scope: ['user:read:follows'],
        token_type: 'bearer',
      });
    }
    return jsonResponse({ status: 404, message: 'Not Found' }, 404);
  }

  if (url.hostname === 'api.twitch.tv') {
    const isApp = auth === 'Bearer mock-app-token';
    const isUser = auth === 'Bearer mock-user-token';
    if (!isApp && !isUser) return jsonResponse({ error: 'Unauthorized', status: 401, message: 'Invalid OAuth token' }, 401);
    twitchCalls.push({ kind: 'helix', path: url.pathname, search: url.search, auth: isUser ? 'user' : 'app' });

    if (url.pathname === '/helix/users') {
      const logins = url.searchParams.getAll('login');
      if (logins.length === 0) return jsonResponse({ data: [twitchAccount] });
      return jsonResponse({ data: profiles.filter((profile) => logins.includes(profile.login)) });
    }

    if (url.pathname === '/helix/channels/followed') {
      if (!isUser) return jsonResponse({ error: 'Unauthorized' }, 401);
      if (url.searchParams.get('user_id') !== twitchAccount.id) return jsonResponse({ error: 'Bad Request' }, 400);
      if (url.searchParams.get('after') === 'page-two') {
        // "cozy_one" appears again on page two to exercise duplicate skipping.
        // The last follow has no broadcaster_login and must be skipped too.
        return jsonResponse({ data: [followCozy, followNight, followNoLogin], pagination: {} });
      }
      return jsonResponse({ data: [followCozy, followLuna], pagination: { cursor: 'page-two' } });
    }

    if (url.pathname === '/helix/streams/followed') {
      if (!isUser) return jsonResponse({ error: 'Unauthorized' }, 401);
      return jsonResponse({ data: [liveStream], pagination: {} });
    }

    if (url.pathname === '/helix/streams') {
      const logins = url.searchParams.getAll('user_login');
      const data = [];
      if (logins.includes('cozy_one')) data.push(liveStream);
      if (logins.includes('no_pic_add')) data.push(noPicLiveStream);
      return jsonResponse({ data, pagination: {} });
    }

    if (url.pathname === '/helix/videos') {
      const userId = url.searchParams.get('user_id') || '';
      const videos = archiveVideos[userId] || [];
      return jsonResponse({
        data: videos.map((video, index) => ({
          id: `video-${userId}-${index}`,
          user_id: userId,
          type: 'archive',
          duration: video.duration,
          created_at: video.created_at,
        })),
      });
    }

    return jsonResponse({ status: 404, message: 'Not Found' }, 404);
  }

  if (url.hostname === 'updates.example.test' || url.hostname === 'api.github.com') {
    updateFeedCalls.push(url.toString());
    return jsonResponse(url.hostname === 'api.github.com'
      ? {
          tag_name: `v${appVersion}`,
          html_url: `https://github.com/ariboops/hanging-out-twitch-tracker/releases/tag/v${appVersion}`,
          body: '',
        }
      : { version: appVersion, url: 'https://hangingout.app/releases', notes: 'Already current' });
  }

  return originalFetch(input, init);
}

globalThis.fetch = mockTwitch;

// ---------- HTTP helpers (use the real fetch, so these hit the real app server) ----------
let cookie = '';

async function appRequest(pathname, { method = 'GET', body, redirect = 'manual', headers = {} } = {}) {
  let lastError = null;
  // After the server restarts, the test client's keep-alive pool can hold a closed socket.
  // A real browser retries transparently, so allow one retry for that case.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await originalFetch(`${DESKTOP_ORIGIN}${pathname}`, {
        method,
        headers: {
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          ...(cookie ? { cookie } : {}),
          ...headers,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect,
      });
      for (const entry of response.headers.getSetCookie?.() || []) {
        const pair = entry.split(';')[0];
        if (pair.startsWith('ho_session=')) cookie = pair;
      }
      return response;
    } catch (error) {
      lastError = error;
      await wait(40);
    }
  }
  throw lastError;
}

async function readJson(response) {
  return response.json();
}

const serverOptions = {
  dev: false,
  port: DESKTOP_PORT,
  host: DESKTOP_HOST,
  desktopOrigin: DESKTOP_ORIGIN,
  dataDir,
};

let handle = null;

try {
  // ---------- Desktop address ----------
  check(
    'the production desktop config keeps the documented fixed callback',
    defaultDesktopConfig.DEFAULT_DESKTOP_PORT === 43117 &&
      defaultDesktopConfig.DESKTOP_PORT === 43117 &&
      defaultDesktopConfig.DESKTOP_CALLBACK_URL === 'http://localhost:43117/api/twitch/import/callback',
    JSON.stringify({
      port: defaultDesktopConfig.DESKTOP_PORT,
      callback: defaultDesktopConfig.DESKTOP_CALLBACK_URL,
    }),
  );
  check(
    'desktop tests use an isolated loopback port',
    DESKTOP_PORT === isolatedDesktopPort && DESKTOP_PORT !== defaultDesktopConfig.DESKTOP_PORT && DESKTOP_PORT > 0,
    JSON.stringify({ isolatedDesktopPort, activePort: DESKTOP_PORT }),
  );
  process.env.TRUST_PROXY = '1';
  handle = await startServer(serverOptions);
  delete process.env.TRUST_PROXY;
  check('desktop server ignores the web TRUST_PROXY setting', !handle.app.get('trust proxy'), String(handle.app.get('trust proxy')));
  check('desktop server uses the isolated localhost origin', handle.url === DESKTOP_ORIGIN, handle.url);
  check('desktop server uses the isolated test port', handle.port === DESKTOP_PORT, String(handle.port));
  check(
    'callback URL uses the isolated test port',
    DESKTOP_CALLBACK_URL === `http://localhost:${DESKTOP_PORT}/api/twitch/import/callback`,
    DESKTOP_CALLBACK_URL,
  );

  let response = await originalFetch(`${DESKTOP_ORIGIN}/`);
  check('desktop UI loads from the test origin', response.status === 200 && (await response.text()).includes('Hanging Out'));

  response = await originalFetch(`http://127.0.0.1:${DESKTOP_PORT}/api/meta`);
  check('IPv4 loopback reaches the desktop server', response.status === 200);
  try {
    response = await originalFetch(`http://[::1]:${DESKTOP_PORT}/api/meta`);
    check('IPv6 loopback reaches the desktop server', response.status === 200);
  } catch (error) {
    check('IPv6 loopback reaches the desktop server', false, error.message);
  }

  response = await appRequest(`/api/meta?origin=${encodeURIComponent('https://attacker.example')}`);
  const meta = await readJson(response);
  check(
    'desktop metadata reports Twitch mode, desktop mode and the fixed callback',
    meta.desktop === true &&
      meta.callbackUrl === DESKTOP_CALLBACK_URL &&
      Object.keys(meta)
        .sort()
        .join(',') ===
        'callbackUrl,configFileFound,demoAvailable,desktop,emailResetAvailable,mode,twitchClientIdRead,twitchClientSecretRead,twitchConfigured' &&
      meta.mode === 'twitch' &&
      meta.twitchConfigured === true &&
      meta.twitchClientIdRead === true &&
      meta.twitchClientSecretRead === true &&
      meta.configFileFound === false &&
      meta.demoAvailable === false &&
      meta.emailResetAvailable === false,
    JSON.stringify(meta),
  );
  check('PUBLIC_URL and origin hints cannot change the desktop callback', meta.callbackUrl === DESKTOP_CALLBACK_URL, meta.callbackUrl);

  // ---------- Account + OAuth start ----------
  process.env.COOKIE_SECURE = 'true';
  try {
    response = await appRequest('/api/auth/register', {
      method: 'POST',
      body: { username: 'desk_tester', displayName: 'Desk Tester', password: 'super-secret-123', avatarSeed: 3 },
    });
  } finally {
    delete process.env.COOKIE_SECURE;
  }
  const registration = await readJson(response);
  check(
    'account registration works in desktop mode with the shared avatar and default theme',
    response.status === 201 &&
      registration.user.avatarSeed === 3 &&
      registration.user.avatarUrl === makeAvatar('Desk Tester', 3) &&
      registration.user.theme === 'lavender',
    `status ${response.status}`,
  );
  const registrationSessionCookie =
    (response.headers.getSetCookie?.() || []).find((entry) => entry.startsWith('ho_session=')) || '';
  check(
    'desktop session cookies stay non-Secure when COOKIE_SECURE is true',
    /HttpOnly/i.test(registrationSessionCookie) &&
      /SameSite=Lax/i.test(registrationSessionCookie) &&
      /Path=\//i.test(registrationSessionCookie) &&
      !/;\s*Secure(?:;|$)/i.test(registrationSessionCookie),
    registrationSessionCookie,
  );
  check(
    'new accounts start with default recommendation settings',
    registration.user.recommendations?.enabled === true &&
      registration.user.recommendations?.minDays === 7 &&
      registration.user.recommendations?.minPercent === 80 &&
      registration.user.recommendations?.maxPercent === 120 &&
      registration.user.recommendations?.includeNeverVisited === true,
    JSON.stringify(registration.user.recommendations),
  );
  const storedAccount = handle.store.data.users.find((candidate) => candidate.username === 'desk_tester');
  delete storedAccount.recommendations;
  delete storedAccount.theme;
  const legacyPayload = await readJson(await appRequest('/api/watchlist'));
  check(
    'accounts saved without recommendation settings or a theme get the defaults',
    legacyPayload.user.recommendations?.enabled === true &&
      legacyPayload.user.recommendations?.minDays === 7 &&
      legacyPayload.user.recommendations?.minPercent === 80 &&
      legacyPayload.user.recommendations?.maxPercent === 120 &&
      legacyPayload.user.recommendations?.includeNeverVisited === true &&
      legacyPayload.user.theme === 'lavender',
    JSON.stringify({ recommendations: legacyPayload.user.recommendations, theme: legacyPayload.user.theme }),
  );

  response = await appRequest('/api/me', {
    method: 'PATCH',
    body: {
      recommendations: {
        enabled: true,
        minDays: 14,
        minPercent: 60,
        maxPercent: 140,
        includeNeverVisited: false,
      },
    },
  });
  const savedRecommendations = await readJson(response);
  check(
    'recommendation settings save with the account',
    response.status === 200 &&
      savedRecommendations.user.recommendations?.enabled === true &&
      savedRecommendations.user.recommendations?.minDays === 14 &&
      savedRecommendations.user.recommendations?.minPercent === 60 &&
      savedRecommendations.user.recommendations?.maxPercent === 140 &&
      savedRecommendations.user.recommendations?.includeNeverVisited === false,
    JSON.stringify(savedRecommendations.user?.recommendations),
  );

  response = await appRequest('/api/me', { method: 'PATCH', body: { recommendations: { minDays: 0 } } });
  let invalidRecommendation = await readJson(response);
  check(
    'recommendation visit cutoff rejects out-of-range days',
    response.status === 400 && /Visit cutoff/.test(invalidRecommendation.error || ''),
    JSON.stringify(invalidRecommendation),
  );
  response = await appRequest('/api/me', { method: 'PATCH', body: { recommendations: { maxPercent: 301 } } });
  invalidRecommendation = await readJson(response);
  check(
    'recommendation live-length window rejects out-of-range percents',
    response.status === 400 && /Live-length window/.test(invalidRecommendation.error || ''),
    JSON.stringify(invalidRecommendation),
  );
  response = await appRequest('/api/me', {
    method: 'PATCH',
    body: { recommendations: { minPercent: 150, maxPercent: 140 } },
  });
  invalidRecommendation = await readJson(response);
  check(
    'recommendation live-length window rejects a low end at or above the high end',
    response.status === 400 && /below the high end/.test(invalidRecommendation.error || ''),
    JSON.stringify(invalidRecommendation),
  );
  response = await appRequest('/api/me', {
    method: 'PATCH',
    body: { recommendations: { includeNeverVisited: 'yes' } },
  });
  invalidRecommendation = await readJson(response);
  check(
    'recommendation switches must be true or false',
    response.status === 400 && /includeNeverVisited/.test(invalidRecommendation.error || ''),
    JSON.stringify(invalidRecommendation),
  );
  response = await appRequest('/api/me', {
    method: 'PATCH',
    body: { displayName: 'Should Not Save', alertMode: 'off', recommendations: { minDays: 0 } },
  });
  invalidRecommendation = await readJson(response);
  check(
    'a rejected PATCH rejects mixed field updates',
    response.status === 400 && /Visit cutoff/.test(invalidRecommendation.error || ''),
    JSON.stringify(invalidRecommendation),
  );
  const watchlistAfterInvalid = await readJson(await appRequest('/api/watchlist'));
  check(
    'saved recommendation settings appear in the payload and rejected updates change nothing',
    watchlistAfterInvalid.user.recommendations?.enabled === true &&
      watchlistAfterInvalid.user.recommendations?.minDays === 14 &&
      watchlistAfterInvalid.user.recommendations?.minPercent === 60 &&
      watchlistAfterInvalid.user.recommendations?.maxPercent === 140 &&
      watchlistAfterInvalid.user.recommendations?.includeNeverVisited === false &&
      watchlistAfterInvalid.user.displayName === 'Desk Tester' &&
      watchlistAfterInvalid.user.alertMode === 'favorites',
    JSON.stringify({
      recommendations: watchlistAfterInvalid.user?.recommendations,
      displayName: watchlistAfterInvalid.user?.displayName,
      alertMode: watchlistAfterInvalid.user?.alertMode,
    }),
  );

  response = await appRequest('/api/me', { method: 'PATCH', body: { theme: 'ocean' } });
  const savedTheme = await readJson(response);
  check(
    'theme saves with the account',
    response.status === 200 && savedTheme.user?.theme === 'ocean',
    JSON.stringify({ status: response.status, theme: savedTheme.user?.theme }),
  );
  response = await appRequest('/api/me', { method: 'PATCH', body: { theme: 'neon' } });
  const invalidTheme = await readJson(response);
  check(
    'an unknown theme is rejected',
    response.status === 400 && /Theme/.test(invalidTheme.error || ''),
    JSON.stringify(invalidTheme),
  );
  response = await appRequest('/api/me', {
    method: 'PATCH',
    body: { theme: 'midnight', displayName: 'Theme Should Not Save', recommendations: { minDays: 0 } },
  });
  const mixedThemePatch = await readJson(response);
  const watchlistAfterThemeInvalid = await readJson(await appRequest('/api/watchlist'));
  check(
    'a rejected PATCH keeps the saved theme and rejects mixed field updates',
    response.status === 400 &&
      watchlistAfterThemeInvalid.user.theme === 'ocean' &&
      watchlistAfterThemeInvalid.user.displayName === 'Desk Tester',
    JSON.stringify({ status: response.status, error: mixedThemePatch.error, theme: watchlistAfterThemeInvalid.user?.theme, displayName: watchlistAfterThemeInvalid.user?.displayName }),
  );
  response = await appRequest('/api/me', { method: 'PATCH', body: { theme: 42 } });
  check('a theme must be a known theme name', response.status === 400);
  response = await appRequest('/api/me', { method: 'PATCH', body: { theme: 'system' } });
  const systemTheme = await readJson(response);
  const watchlistAfterSystemTheme = await readJson(await appRequest('/api/watchlist'));
  check(
    'the System theme choice saves with the account and appears in the payload',
    response.status === 200 &&
      systemTheme.user?.theme === 'system' &&
      watchlistAfterSystemTheme.user?.theme === 'system',
    JSON.stringify({ status: response.status, responseTheme: systemTheme.user?.theme, payloadTheme: watchlistAfterSystemTheme.user?.theme }),
  );

  response = await appRequest(`/api/twitch/import/start?origin=${encodeURIComponent('https://attacker.example')}`);
  const authorizeLocation = response.headers.get('location') || '';
  const authorizeUrl = new URL(authorizeLocation || 'https://invalid.test');
  const oauthState = authorizeUrl.searchParams.get('state') || '';
  check('import start redirects to the Twitch authorize endpoint', response.status === 302 && authorizeUrl.origin === 'https://id.twitch.tv' && authorizeUrl.pathname === '/oauth2/authorize', authorizeLocation);
  check(
    'authorize request uses the exact fixed callback URL',
    authorizeUrl.searchParams.get('redirect_uri') === DESKTOP_CALLBACK_URL,
    authorizeUrl.searchParams.get('redirect_uri'),
  );
  check(
    'authorize request has the right client, flow and scope',
    authorizeUrl.searchParams.get('client_id') === process.env.TWITCH_CLIENT_ID &&
      authorizeUrl.searchParams.get('response_type') === 'code' &&
      authorizeUrl.searchParams.get('scope') === 'user:read:follows' &&
      oauthState.length >= 20,
  );

  // ---------- Twitch redirects back to the fixed localhost callback ----------
  response = await appRequest(`/api/twitch/import/callback?code=mock-auth-code&state=${encodeURIComponent(oauthState)}`);
  const resultLocation = response.headers.get('location') || '';
  const resultUrl = new URL(resultLocation || 'https://invalid.test');
  check('callback is handled on the fixed localhost origin', response.status === 302, `status ${response.status}, location ${resultLocation}`);
  check(
    'callback returns to the desktop app with import counts',
    resultUrl.origin === DESKTOP_ORIGIN &&
      resultUrl.pathname === '/' &&
      resultUrl.searchParams.get('import') === 'ok' &&
      resultUrl.searchParams.get('added') === '3' &&
      resultUrl.searchParams.get('skipped') === '2',
    resultLocation,
  );

  const exchange = twitchCalls.find((call) => call.kind === 'exchange-code');
  check(
    'token exchange sends the exact fixed redirect_uri and code',
    exchange?.grantType === 'authorization_code' &&
      exchange?.code === 'mock-auth-code' &&
      exchange?.redirectUri === DESKTOP_CALLBACK_URL &&
      exchange?.clientSecret === process.env.TWITCH_CLIENT_SECRET,
    JSON.stringify(exchange),
  );
  const followedCalls = twitchCalls.filter((call) => call.kind === 'helix' && call.path === '/helix/channels/followed');
  check('all pages of followed channels are fetched', followedCalls.length === 2 && followedCalls.every((call) => call.auth === 'user'), `pages: ${followedCalls.length}`);

  response = await appRequest('/?import=ok&added=3&skipped=2');
  check('app page loads at the post-import URL', response.status === 200 && (await response.text()).includes('Hanging Out'));

  // ---------- Imported data ----------
  response = await appRequest('/api/watchlist');
  let watchlist = await readJson(response);
  const byLogin = (login) => watchlist.streamers.find((streamer) => streamer.login === login);
  check(
    'watchlist payload omits the removed stream link and config fields',
    watchlist.streamers.every((streamer) => !('streamUrl' in streamer)) && !('twitchConfigured' in watchlist),
    JSON.stringify({ streamerKeys: Object.keys(watchlist.streamers[0] || {}), payloadKeys: Object.keys(watchlist) }),
  );
  check(
    'three new followed channels are imported',
    watchlist.streamers.length === 3 && Boolean(byLogin('cozy_one') && byLogin('luna_fan') && byLogin('night_owl')),
    JSON.stringify(watchlist.streamers.map((streamer) => streamer.login)),
  );
  check('the repeated follow on page two is skipped', watchlist.streamers.filter((streamer) => streamer.login === 'cozy_one').length === 1);
  check(
    'follows with no broadcaster login are skipped before lookup and import',
    resultUrl.searchParams.get('skipped') === '2' &&
      watchlist.streamers.every((streamer) => typeof streamer.login === 'string' && streamer.login.length > 0) &&
      watchlist.streamers.every((streamer) => streamer.displayName !== 'No Login') &&
      !('' in handle.store.data.channels) &&
      twitchCalls
        .filter((call) => call.kind === 'helix' && call.path === '/helix/users' && call.auth === 'app')
        .every((call) => new URLSearchParams(call.search).getAll('login').every((login) => login.length > 0)),
    JSON.stringify({ skipped: resultUrl.searchParams.get('skipped'), logins: watchlist.streamers.map((streamer) => streamer.login) }),
  );
  check(
    'profile names and pictures come from Twitch with a generated fallback',
    byLogin('cozy_one')?.displayName === 'Cozy One' &&
      byLogin('cozy_one')?.avatarUrl === 'https://static.example.test/cozy.png' &&
      byLogin('luna_fan')?.displayName === 'Luna Fan' &&
      byLogin('luna_fan')?.avatarUrl === 'https://static.example.test/luna.png' &&
      byLogin('night_owl')?.displayName === 'Night Owl' &&
      byLogin('night_owl')?.avatarUrl === makeAvatar('Night Owl', 'night_owl'.length),
  );
  check(
    'the followed live stream is marked live with its details',
    byLogin('cozy_one')?.isLive === true &&
      byLogin('cozy_one')?.liveStartedAt === liveStartedAt &&
      byLogin('cozy_one')?.liveTitle === 'Cozy test stream' &&
      byLogin('cozy_one')?.gameName === 'Minecraft' &&
      byLogin('cozy_one')?.viewerCount === 321 &&
      byLogin('luna_fan')?.isLive === false &&
      byLogin('night_owl')?.isLive === false,
  );
  check(
    'imported channels start unvisited, offline friends included',
    watchlist.streamers.every((streamer) => streamer.lastVisitedAt === null && streamer.favorite === false),
  );

  // Archive videos are loaded in the background after the redirect.
  const averageDeadline = Date.now() + 3000;
  while (
    Date.now() < averageDeadline &&
    !watchlist.streamers.every((streamer) => typeof streamer.avgSeconds === 'number' && streamer.avgStartMinute !== null)
  ) {
    await wait(40);
    watchlist = await readJson(await appRequest('/api/watchlist'));
  }
  check(
    'average stream length fills in from recent archive videos',
    byLogin('cozy_one')?.avgSeconds === 10800 &&
      byLogin('cozy_one')?.avgSamples === 2 &&
      byLogin('luna_fan')?.avgSeconds === 7200 &&
      byLogin('luna_fan')?.avgSamples === 3 &&
      byLogin('night_owl')?.avgSeconds === 3600 &&
      byLogin('night_owl')?.avgSamples === 2,
    JSON.stringify(watchlist.streamers.map((streamer) => [streamer.login, streamer.avgSeconds, streamer.avgSamples])),
  );
  check(
    'usual stream start time fills in from archive start times, including near midnight',
    byLogin('cozy_one')?.avgStartMinute === 19 * 60 &&
      byLogin('cozy_one')?.avgStartSamples === 2 &&
      byLogin('luna_fan')?.avgStartMinute === 15 * 60 + 10 &&
      byLogin('luna_fan')?.avgStartSamples === 3 &&
      byLogin('night_owl')?.avgStartMinute === 0 &&
      byLogin('night_owl')?.avgStartSamples === 2,
    JSON.stringify(
      watchlist.streamers.map((streamer) => [streamer.login, streamer.avgStartMinute, streamer.avgStartSamples]),
    ),
  );

  // ---------- Nicknames ----------
  response = await appRequest('/api/watchlist/cozy_one', {
    method: 'PATCH',
    body: { nickname: '  Cozy   Buddy  ' },
  });
  const nicknamed = await readJson(response);
  check(
    'a nickname saves cleaned up without changing the Twitch name',
    response.status === 200 &&
      nicknamed.streamer?.nickname === 'Cozy Buddy' &&
      nicknamed.streamer?.displayName === 'Cozy One' &&
      nicknamed.undo?.label === 'Changed nickname for Cozy One',
    JSON.stringify({ status: response.status, streamer: nicknamed.streamer, undo: nicknamed.undo, error: nicknamed.error }),
  );
  const afterNickname = await readJson(await appRequest('/api/watchlist'));
  check(
    'the watchlist payload includes the saved nickname',
    afterNickname.streamers?.find((streamer) => streamer.login === 'cozy_one')?.nickname === 'Cozy Buddy' &&
      afterNickname.streamers?.every((streamer) => streamer.nickname === null || typeof streamer.nickname === 'string'),
    JSON.stringify(afterNickname.streamers?.map((streamer) => [streamer.login, streamer.nickname])),
  );
  response = await appRequest('/api/watchlist/cozy_one', { method: 'PATCH', body: {} });
  check('a watchlist update needs favorite or nickname', response.status === 400);
  response = await appRequest('/api/watchlist/cozy_one', {
    method: 'PATCH',
    body: { favorite: true, nickname: 'Both' },
  });
  check('a watchlist update cannot mix favorite and nickname', response.status === 400);
  response = await appRequest('/api/watchlist/cozy_one', { method: 'PATCH', body: { nickname: 42 } });
  check('a nickname must be text', response.status === 400);
  response = await appRequest('/api/watchlist/cozy_one', {
    method: 'PATCH',
    body: { nickname: 'x'.repeat(41) },
  });
  check('a nickname is limited to 40 characters', response.status === 400);
  response = await appRequest('/api/undo', { method: 'POST' });
  const afterNicknameUndo = await readJson(response);
  check(
    'undo removes a new nickname',
    response.status === 200 &&
      afterNicknameUndo.undoneLabel === 'Changed nickname for Cozy One' &&
      afterNicknameUndo.streamers?.find((streamer) => streamer.login === 'cozy_one')?.nickname === null,
    JSON.stringify({ label: afterNicknameUndo.undoneLabel, undo: afterNicknameUndo.undo, error: afterNicknameUndo.error }),
  );
  response = await appRequest('/api/watchlist/cozy_one', { method: 'PATCH', body: { nickname: 'Cozy Buddy' } });
  await readJson(response);
  response = await appRequest('/api/watchlist/cozy_one', { method: 'PATCH', body: { nickname: '   ' } });
  const clearedNickname = await readJson(response);
  check(
    'an empty nickname clears the nickname and keeps the Twitch name',
    response.status === 200 &&
      clearedNickname.streamer?.nickname === null &&
      clearedNickname.streamer?.displayName === 'Cozy One' &&
      clearedNickname.undo?.label === 'Changed nickname for Cozy Buddy',
    JSON.stringify(clearedNickname.streamer),
  );
  response = await appRequest('/api/undo', { method: 'POST' });
  const afterClearUndo = await readJson(response);
  check(
    'undo brings back a cleared nickname',
    response.status === 200 &&
      afterClearUndo.streamers?.find((streamer) => streamer.login === 'cozy_one')?.nickname === 'Cozy Buddy',
    JSON.stringify(afterClearUndo.streamers?.find((streamer) => streamer.login === 'cozy_one')),
  );

  // A stream that restarts with a new Twitch start time must reset its live timer.
  const restartedAt = new Date(Date.now() - 25 * 60 * 1000).toISOString();
  liveStream.started_at = restartedAt;
  response = await appRequest('/api/sync', { method: 'POST' });
  const synced = await readJson(response);
  const cozyAfterRestart = synced.streamers.find((streamer) => streamer.login === 'cozy_one');
  check(
    'a changed Twitch stream start time resets the live timer',
    response.status === 200 && cozyAfterRestart?.isLive === true && cozyAfterRestart?.liveStartedAt === restartedAt,
    JSON.stringify({ startedAt: cozyAfterRestart?.liveStartedAt, expected: restartedAt }),
  );

  // ---------- Weekly recap history ----------
  const recapBefore = await readJson(await appRequest('/api/watchlist'));
  check(
    'a new account starts with an empty weekly recap',
    recapBefore.weeklyRecap?.hangouts === 0 && recapBefore.weeklyRecap?.friendsVisited === 0,
    JSON.stringify(recapBefore.weeklyRecap),
  );
  response = await appRequest('/api/watchlist/cozy_one/watch', { method: 'POST' });
  const firstWatch = await readJson(response);
  check(
    'watching starts a hangout and adds the friend to the weekly recap',
    response.status === 200 && firstWatch.weeklyRecap?.hangouts === 1 && firstWatch.weeklyRecap?.friendsVisited === 1,
    JSON.stringify({ recap: firstWatch.weeklyRecap, hangout: firstWatch.hangout }),
  );
  check(
    'watch undo labels use the nickname when one is set',
    firstWatch.undo?.label === 'Watched Cozy Buddy',
    JSON.stringify(firstWatch.undo),
  );
  response = await appRequest('/api/watchlist/cozy_one/watch', { method: 'POST' });
  const repeatWatch = await readJson(response);
  check(
    'watching the same friend again does not add another hangout',
    repeatWatch.hangout?.startedAt === firstWatch.hangout?.startedAt &&
      repeatWatch.weeklyRecap?.hangouts === 1 &&
      repeatWatch.weeklyRecap?.friendsVisited === 1,
    JSON.stringify({ recap: repeatWatch.weeklyRecap, hangout: repeatWatch.hangout }),
  );
  response = await appRequest('/api/watchlist/luna_fan/visit', { method: 'POST' });
  const firstVisit = await readJson(response);
  check(
    'marking a new friend visited adds a friend but not a hangout',
    firstVisit.weeklyRecap?.hangouts === 1 && firstVisit.weeklyRecap?.friendsVisited === 2,
    JSON.stringify(firstVisit.weeklyRecap),
  );
  response = await appRequest('/api/watchlist/luna_fan/visit', { method: 'POST' });
  const repeatVisit = await readJson(response);
  check(
    'visiting the same friend again keeps one friend in the recap',
    repeatVisit.weeklyRecap?.hangouts === 1 && repeatVisit.weeklyRecap?.friendsVisited === 2,
    JSON.stringify(repeatVisit.weeklyRecap),
  );
  response = await appRequest('/api/hangout/end', { method: 'POST' });
  const endedHangout = await readJson(response);
  const afterHangoutEnd = await readJson(await appRequest('/api/watchlist'));
  check(
    'ending a hangout keeps its recap count',
    response.status === 200 &&
      endedHangout.hangout === null &&
      afterHangoutEnd.hangout === null &&
      afterHangoutEnd.weeklyRecap?.hangouts === 1 &&
      afterHangoutEnd.weeklyRecap?.friendsVisited === 2,
    JSON.stringify({ hangout: afterHangoutEnd.hangout, recap: afterHangoutEnd.weeklyRecap }),
  );

  // ---------- Error and replay paths ----------
  response = await appRequest(`/api/twitch/import/callback?code=replay&state=${encodeURIComponent(oauthState)}`);
  const replayUrl = new URL(response.headers.get('location') || 'https://invalid.test');
  check(
    'reusing an import link returns to the fixed desktop origin with an error',
    response.status === 302 &&
      replayUrl.origin === DESKTOP_ORIGIN &&
      replayUrl.searchParams.get('import') === 'error' &&
      /expired|already used/i.test(replayUrl.searchParams.get('message') || ''),
    response.headers.get('location') || '',
  );

  response = await appRequest('/api/twitch/import/start');
  const cancelState = new URL(response.headers.get('location') || 'https://invalid.test').searchParams.get('state') || '';
  response = await appRequest(`/api/twitch/import/callback?error=access_denied&state=${encodeURIComponent(cancelState)}`);
  const cancelUrl = new URL(response.headers.get('location') || 'https://invalid.test');
  check(
    'cancelled Twitch sign-in returns to the desktop app with a clear error',
    response.status === 302 &&
      cancelUrl.origin === DESKTOP_ORIGIN &&
      cancelUrl.searchParams.get('import') === 'error' &&
      cancelUrl.searchParams.get('message') === 'Twitch access was cancelled.',
    response.headers.get('location') || '',
  );

  response = await appRequest('/api/twitch/import/callback?code=whatever&state=not-a-real-state');
  const unknownStateUrl = new URL(response.headers.get('location') || 'https://invalid.test');
  check(
    'an unknown OAuth state is rejected at the fixed origin',
    response.status === 302 &&
      unknownStateUrl.origin === DESKTOP_ORIGIN &&
      unknownStateUrl.searchParams.get('import') === 'error',
    response.headers.get('location') || '',
  );

  watchlist = await readJson(await appRequest('/api/watchlist'));
  check('failed and repeated imports do not duplicate or remove channels', watchlist.streamers.length === 3);

  // ---------- Port conflict and stable restart ----------
  await handle.close();
  handle = null;

  let mismatchError = null;
  try {
    const bad = await startServer({ ...serverOptions, port: DESKTOP_PORT + 1 });
    await bad.close();
  } catch (error) {
    mismatchError = error;
  }
  check(
    'a desktop port that differs from desktopOrigin is rejected',
    mismatchError instanceof Error && /desktopOrigin/.test(mismatchError.message) && mismatchError.message.includes(String(DESKTOP_PORT)),
    mismatchError?.message || 'server started with a mismatched port',
  );

  let hostMismatchError = null;
  try {
    const bad = await startServer({ ...serverOptions, host: '127.0.0.1' });
    await bad.close();
  } catch (error) {
    hostMismatchError = error;
  }
  check(
    'a localhost desktopOrigin requires the dual-loopback localhost host',
    hostMismatchError instanceof Error && /desktopOrigin/.test(hostMismatchError.message) && /localhost/.test(hostMismatchError.message),
    hostMismatchError?.message || 'server started with a host that only covers IPv4',
  );

  const blocker = http.createServer((_request, response) => response.end('busy'));
  await new Promise((resolve, reject) => {
    blocker.once('error', reject);
    blocker.listen(DESKTOP_PORT, '127.0.0.1', resolve);
  });
  let conflictError = null;
  try {
    await startServer(serverOptions);
  } catch (error) {
    conflictError = error;
  }
  check(
    'a busy fixed port fails with EADDRINUSE instead of choosing a random port',
    conflictError?.code === 'EADDRINUSE',
    conflictError ? String(conflictError.code || conflictError.message) : 'server started unexpectedly',
  );
  await new Promise((resolve) => blocker.close(resolve));

  // If IPv4 binds but IPv6 fails, the half-started server must release IPv4.
  const blocker6 = http.createServer((_request, response) => response.end('busy6'));
  let ipv6Blocked = true;
  try {
    await new Promise((resolve, reject) => {
      blocker6.once('error', reject);
      blocker6.listen(DESKTOP_PORT, '::1', resolve);
    });
  } catch {
    ipv6Blocked = false;
  }
  if (ipv6Blocked) {
    let ipv6ConflictError = null;
    try {
      const bad = await startServer(serverOptions);
      await bad.close();
    } catch (error) {
      ipv6ConflictError = error;
    }
    check(
      'a busy IPv6 loopback port fails with EADDRINUSE instead of a random port',
      ipv6ConflictError?.code === 'EADDRINUSE',
      ipv6ConflictError ? String(ipv6ConflictError.code || ipv6ConflictError.message) : 'server started unexpectedly',
    );

    const probe = http.createServer((_request, response) => response.end('free'));
    let ipv4Free = false;
    try {
      await new Promise((resolve, reject) => {
        probe.once('error', reject);
        probe.listen(DESKTOP_PORT, '127.0.0.1', resolve);
      });
      ipv4Free = true;
    } catch {
      ipv4Free = false;
    }
    if (probe.listening) await new Promise((resolve) => probe.close(resolve));
    check('a failed IPv6 bind releases the IPv4 loopback port', ipv4Free);
    await new Promise((resolve) => blocker6.close(resolve));
  } else {
    console.log('SKIP IPv6 busy-port cleanup check (IPv6 loopback is not available on this machine).');
  }

  handle = await startServer(serverOptions);
  check('restarting returns the same fixed origin', handle.url === DESKTOP_ORIGIN && handle.port === DESKTOP_PORT, handle.url);
  const restartedMeta = await readJson(await appRequest(`/api/meta?origin=${encodeURIComponent('https://different.example')}`));
  check('restarting keeps the exact same callback URL', restartedMeta.callbackUrl === DESKTOP_CALLBACK_URL && restartedMeta.desktop === true, restartedMeta.callbackUrl);
  const persisted = await readJson(await appRequest('/api/watchlist'));
  check('imported channels survive a desktop restart', persisted.streamers.length === 3 && persisted.hangout === null);
  check(
    'the saved System theme survives a desktop restart',
    persisted.user?.theme === 'system',
    JSON.stringify({ theme: persisted.user?.theme }),
  );
  check(
    'weekly recap history survives a desktop restart',
    persisted.weeklyRecap?.hangouts === 1 && persisted.weeklyRecap?.friendsVisited === 2,
    JSON.stringify(persisted.weeklyRecap),
  );
  const persistedHistory = handle.store.data.users.find((user) => user.username === 'desk_tester')?.history ?? [];
  check(
    'history storage keeps the hangout and visit events',
    Array.isArray(persistedHistory) &&
      persistedHistory.filter((entry) => entry.type === 'hangout').length === 1 &&
      persistedHistory.filter((entry) => entry.type === 'visit').length === 4 &&
      persistedHistory.every((entry) => typeof entry.login === 'string' && typeof entry.at === 'string'),
    JSON.stringify(persistedHistory),
  );
  // ---------- History extras, backup, recovery, settings, updates, live events ----------
  const meResponse = await readJson(await appRequest('/api/auth/me'));
  check(
    'new accounts start with recap, startup and recovery defaults',
    meResponse.user?.recapRange === 'rolling' &&
      meResponse.user?.launchAtLogin === false &&
      meResponse.user?.hasRecoveryCode === false,
    JSON.stringify(meResponse.user),
  );

  response = await appRequest('/api/history');
  const historyPayload = await readJson(response);
  const wrap = historyPayload.wrap;
  check(
    'history endpoint returns the weekly wrap with top friend and new friend',
    response.status === 200 &&
      wrap?.hangouts === 1 &&
      wrap?.friendsVisited === 2 &&
      wrap?.topFriend === 'cozy_one' &&
      wrap?.newFriend === 'cozy_one' &&
      wrap?.range === 'rolling' &&
      typeof wrap?.startsAt === 'string',
    JSON.stringify(wrap),
  );
  check(
    'hangout log lists newest events first with type, login and time',
    Array.isArray(historyPayload.events) &&
      historyPayload.events.length === 5 &&
      historyPayload.events[0].type === 'visit' &&
      historyPayload.events.every(
        (event) =>
          ['hangout', 'visit'].includes(event.type) &&
          typeof event.login === 'string' &&
          Number.isFinite(Date.parse(event.at)),
      ) &&
      historyPayload.events.every(
        (event, index, list) => index === 0 || Date.parse(list[index - 1].at) >= Date.parse(event.at),
      ) &&
      historyPayload.retentionDays === 60,
    JSON.stringify(historyPayload.events?.slice(0, 3)),
  );

  response = await appRequest('/api/me', { method: 'PATCH', body: { recapRange: 'calendar', launchAtLogin: true } });
  const rangeSaved = await readJson(response);
  check(
    'recap range and startup setting save with the account',
    response.status === 200 && rangeSaved.user?.recapRange === 'calendar' && rangeSaved.user?.launchAtLogin === true,
    JSON.stringify(rangeSaved.user),
  );
  const calendarHistory = await readJson(await appRequest('/api/history'));
  const calendarStart = new Date(calendarHistory.wrap?.startsAt || '');
  check(
    'calendar recap starts on Monday at 00:00 UTC',
    calendarHistory.wrap?.range === 'calendar' &&
      Number.isFinite(calendarStart.getTime()) &&
      calendarStart.getUTCDay() === 1 &&
      calendarStart.getUTCHours() === 0 &&
      calendarStart.getUTCMinutes() === 0 &&
      calendarStart.getTime() <= Date.now() &&
      Date.now() - calendarStart.getTime() < 7 * 24 * 60 * 60 * 1000,
    `${calendarHistory.wrap?.startsAt} (${Number.isNaN(calendarStart.getTime()) ? 'invalid' : calendarStart.toISOString()})`,
  );
  response = await appRequest('/api/me', { method: 'PATCH', body: { recapRange: 'monthly' } });
  check('invalid recap range is rejected', response.status === 400);
  response = await appRequest('/api/me', { method: 'PATCH', body: { launchAtLogin: 'yes' } });
  check('invalid startup setting is rejected', response.status === 400);
  response = await appRequest('/api/me', { method: 'PATCH', body: { recapRange: 'rolling', launchAtLogin: false } });
  check('recap and startup settings can return to defaults', response.status === 200);

  // Live event stream: open, change live status, and expect a sync push.
  const sseController = new AbortController();
  try {
    const sseResponse = await originalFetch(`${DESKTOP_ORIGIN}/api/events`, {
      headers: { cookie },
      signal: sseController.signal,
    });
    const sseReader = sseResponse.body.getReader();
    const decoder = new TextDecoder();
    let sseBuffer = '';
    let pendingRead = null;
    const pump = async (ms) => {
      const deadline = Date.now() + ms;
      while (Date.now() < deadline) {
        if (!pendingRead) pendingRead = sseReader.read();
        const result = await Promise.race([
          pendingRead.then((value) => ({ value })),
          wait(40).then(() => null),
        ]);
        if (result) {
          pendingRead = null;
          if (result.value.done) break;
          sseBuffer += decoder.decode(result.value.value);
        }
      }
    };
    await pump(250);
    check(
      'live event stream opens as server-sent events',
      sseResponse.status === 200 &&
        (sseResponse.headers.get('content-type') || '').includes('text/event-stream') &&
        sseBuffer.includes('retry:'),
      sseBuffer.slice(0, 80),
    );
    liveStream.started_at = new Date(Date.now() - 5 * 60 * 1000).toISOString();
    await appRequest('/api/sync', { method: 'POST' });
    await pump(600);
    check('a live status change pushes a sync event to open streams', sseBuffer.includes('event: sync'), sseBuffer.slice(0, 160));
    // A regular refresh with the same live state must stay quiet, or clients would loop forever.
    sseBuffer = '';
    await appRequest('/api/sync', { method: 'POST' });
    await pump(450);
    check('an unchanged live refresh does not push another sync event', !sseBuffer.includes('event: sync'), sseBuffer.slice(0, 160));
    pendingRead?.catch(() => {});
    sseController.abort();
    try {
      await sseReader.cancel();
    } catch {
      // The stream is already aborted.
    }
  } catch (sseError) {
    if (sseError?.name !== 'AbortError') throw sseError;
  }

  response = await appRequest('/api/watchlist/export');
  const exported = await readJson(response);
  check(
    'watchlist export downloads a JSON backup of the current list',
    response.status === 200 &&
      (response.headers.get('content-disposition') || '').includes('attachment') &&
      exported.app === 'hanging-out' &&
      exported.version === 1 &&
      exported.account === 'desk_tester' &&
      exported.streamers?.length === 3 &&
      exported.streamers.some((streamer) => streamer.login === 'cozy_one' && streamer.favorite === false) &&
      exported.streamers.some((streamer) => streamer.login === 'cozy_one' && streamer.nickname === 'Cozy Buddy') &&
      exported.streamers.every(
        (streamer) =>
          typeof streamer.login === 'string' &&
          typeof streamer.favorite === 'boolean' &&
          (streamer.nickname === null || typeof streamer.nickname === 'string'),
      ),
    JSON.stringify({ status: response.status, body: exported }).slice(0, 300),
  );
  const restoreBody = {
    streamers: [
      ...exported.streamers.map((streamer) =>
        streamer.login === 'cozy_one' ? { ...streamer, favorite: true, nickname: 'Cozy Pal' } : streamer,
      ),
      { login: 'no_pic_add', favorite: true, nickname: 'New Pal' },
      { login: 'never_exists_xyz', favorite: false },
    ],
  };
  response = await appRequest('/api/watchlist/restore', { method: 'POST', body: restoreBody });
  const restored = await readJson(response);
  check(
    'restore adds missing channels, updates favorites and skips unknown or existing ones',
    response.status === 200 &&
      restored.added?.length === 1 &&
      restored.added[0] === 'no_pic_add' &&
      restored.updated?.length === 1 &&
      restored.updated[0] === 'cozy_one' &&
      restored.skipped === 3 &&
      restored.streamers?.length === 4 &&
      restored.streamers.find((streamer) => streamer.login === 'cozy_one')?.favorite === true &&
      restored.streamers.find((streamer) => streamer.login === 'cozy_one')?.nickname === 'Cozy Pal' &&
      restored.streamers.find((streamer) => streamer.login === 'no_pic_add')?.favorite === true &&
      restored.streamers.find((streamer) => streamer.login === 'no_pic_add')?.nickname === 'New Pal' &&
      restored.undo?.label === 'Restored 2 channels',
    JSON.stringify({
      status: response.status,
      added: restored.added,
      updated: restored.updated,
      skipped: restored.skipped,
      undo: restored.undo,
      error: restored.error,
    }),
  );
  response = await appRequest('/api/watchlist/restore', { method: 'POST', body: { streamers: [] } });
  check('restore rejects an empty backup', response.status === 400);
  response = await appRequest('/api/undo', { method: 'POST' });
  const afterRestoreUndo = await readJson(response);
  check(
    'restore can be undone in one step',
    response.status === 200 &&
      afterRestoreUndo.streamers?.length === 3 &&
      afterRestoreUndo.streamers.find((streamer) => streamer.login === 'cozy_one')?.favorite === false &&
      afterRestoreUndo.streamers.find((streamer) => streamer.login === 'cozy_one')?.nickname === 'Cozy Buddy' &&
      afterRestoreUndo.undo === null,
    JSON.stringify({
      label: afterRestoreUndo.undoneLabel,
      logins: afterRestoreUndo.streamers?.map((entry) => entry.login),
      cozy: afterRestoreUndo.streamers?.find((entry) => entry.login === 'cozy_one'),
      undo: afterRestoreUndo.undo,
    }),
  );

  // Restore nickname edge cases: nickname-only change, explicit clear, and older backups without the field.
  response = await appRequest('/api/watchlist/restore', {
    method: 'POST',
    body: {
      streamers: exported.streamers.map((streamer) =>
        streamer.login === 'cozy_one' ? { ...streamer, nickname: 'Cozy Star' } : streamer,
      ),
    },
  });
  const nicknameOnlyRestore = await readJson(response);
  check(
    'restore updates a nickname when the favorite is unchanged',
    response.status === 200 &&
      nicknameOnlyRestore.updated?.length === 1 &&
      nicknameOnlyRestore.updated[0] === 'cozy_one' &&
      nicknameOnlyRestore.streamers?.find((streamer) => streamer.login === 'cozy_one')?.nickname === 'Cozy Star' &&
      nicknameOnlyRestore.streamers?.find((streamer) => streamer.login === 'cozy_one')?.favorite === false,
    JSON.stringify({ updated: nicknameOnlyRestore.updated, skipped: nicknameOnlyRestore.skipped, error: nicknameOnlyRestore.error }),
  );
  response = await appRequest('/api/watchlist/restore', {
    method: 'POST',
    body: {
      streamers: exported.streamers.map((streamer) =>
        streamer.login === 'cozy_one' ? { ...streamer, nickname: null } : streamer,
      ),
    },
  });
  const clearedByRestore = await readJson(response);
  check(
    'restore with an empty nickname clears the saved nickname',
    response.status === 200 &&
      clearedByRestore.updated?.includes('cozy_one') &&
      clearedByRestore.streamers?.find((streamer) => streamer.login === 'cozy_one')?.nickname === null,
    JSON.stringify({ updated: clearedByRestore.updated, error: clearedByRestore.error }),
  );
  response = await appRequest('/api/watchlist/cozy_one', { method: 'PATCH', body: { nickname: 'Cozy Buddy' } });
  await readJson(response);
  response = await appRequest('/api/watchlist/restore', {
    method: 'POST',
    body: {
      streamers: exported.streamers.map((streamer) =>
        streamer.login === 'cozy_one' ? { login: 'cozy_one', favorite: false } : streamer,
      ),
    },
  });
  const oldBackupRestore = await readJson(response);
  check(
    'an old backup without a nickname keeps the current nickname',
    response.status === 200 &&
      oldBackupRestore.updated?.length === 0 &&
      oldBackupRestore.skipped === 3 &&
      oldBackupRestore.streamers?.find((streamer) => streamer.login === 'cozy_one')?.nickname === 'Cozy Buddy' &&
      oldBackupRestore.streamers?.find((streamer) => streamer.login === 'cozy_one')?.favorite === false,
    JSON.stringify({ updated: oldBackupRestore.updated, skipped: oldBackupRestore.skipped, error: oldBackupRestore.error }),
  );

  response = await appRequest('/api/update');
  const updateInfo = await readJson(response);
  check(
    'update check uses the UPDATE_FEED_URL override',
    response.status === 200 &&
      updateInfo.configured === true &&
      updateInfo.currentVersion === appVersion &&
      updateInfo.latestVersion === appVersion &&
      updateInfo.updateAvailable === false &&
      updateFeedCalls.length === 1 &&
      updateFeedCalls[0] === 'https://updates.example.test/latest.json',
    JSON.stringify({ updateInfo, updateFeedCalls }),
  );

  // Without UPDATE_FEED_URL, the server checks the built-in GitHub Releases feed.
  const savedFeedUrl = process.env.UPDATE_FEED_URL;
  const defaultFeedDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ho-update-default-test-'));
  let defaultFeedHandle = null;
  try {
    delete process.env.UPDATE_FEED_URL;
    const callsBefore = updateFeedCalls.length;
    defaultFeedHandle = await startServer({ dev: false, port: 0, host: '127.0.0.1', dataDir: defaultFeedDir });
    response = await originalFetch(`${defaultFeedHandle.url}/api/update`);
    const defaultUpdateInfo = await readJson(response);
    const defaultCalls = updateFeedCalls.slice(callsBefore);
    check(
      'update check falls back to the GitHub releases feed without an override',
      response.status === 200 &&
        defaultUpdateInfo.configured === true &&
        defaultUpdateInfo.currentVersion === appVersion &&
        defaultUpdateInfo.latestVersion === appVersion &&
        defaultUpdateInfo.updateAvailable === false &&
        defaultCalls.length === 1 &&
        defaultCalls[0] === 'https://api.github.com/repos/ariboops/hanging-out-twitch-tracker/releases/latest',
      JSON.stringify({ defaultUpdateInfo, defaultCalls }),
    );
  } finally {
    if (savedFeedUrl === undefined) delete process.env.UPDATE_FEED_URL;
    else process.env.UPDATE_FEED_URL = savedFeedUrl;
    if (defaultFeedHandle) await defaultFeedHandle.close();
    fs.rmSync(defaultFeedDir, { recursive: true, force: true });
  }

  response = await appRequest('/api/auth/recovery/regenerate', { method: 'POST' });
  const recoveryMade = await readJson(response);
  const recoveryCode = recoveryMade.code || '';
  check(
    'a recovery code can be created and is shown once',
    response.status === 200 &&
      /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/.test(recoveryCode) &&
      recoveryMade.user?.hasRecoveryCode === true &&
      !('recoveryCodeHash' in (recoveryMade.user || {})),
    JSON.stringify({ code: recoveryCode, user: recoveryMade.user }),
  );
  const previousCookie = cookie;
  response = await appRequest('/api/auth/recovery', {
    method: 'POST',
    body: { username: 'desk_tester', code: 'AAAA-AAAA-AAAA', newPassword: 'brand-new-password-1' },
  });
  check('a wrong recovery code is rejected', response.status === 401);
  response = await appRequest('/api/auth/recovery', {
    method: 'POST',
    body: { username: 'desk_tester', code: recoveryCode.toLowerCase(), newPassword: 'brand-new-password-1' },
  });
  const recovered = await readJson(response);
  check(
    'a recovery code resets the password and signs the account in',
    response.status === 200 &&
      recovered.user?.username === 'desk_tester' &&
      recovered.user?.hasRecoveryCode === false,
    JSON.stringify(recovered),
  );
  const oldSessionResponse = await originalFetch(`${DESKTOP_ORIGIN}/api/watchlist`, {
    headers: { cookie: previousCookie },
  });
  await oldSessionResponse.arrayBuffer();
  check('recovering an account signs out its old sessions', oldSessionResponse.status === 401, String(oldSessionResponse.status));
  response = await appRequest('/api/auth/recovery', {
    method: 'POST',
    body: { username: 'desk_tester', code: recoveryCode, newPassword: 'another-password-2' },
  });
  check('a recovery code works only once', response.status === 401);
  response = await appRequest('/api/auth/login', {
    method: 'POST',
    body: { username: 'desk_tester', password: 'super-secret-123' },
  });
  check('the old password no longer works after recovery', response.status === 401);
  response = await appRequest('/api/auth/login', {
    method: 'POST',
    body: { username: 'desk_tester', password: 'brand-new-password-1' },
  });
  const loggedInAgain = await readJson(response);
  check(
    'the new password works after recovery',
    response.status === 200 && loggedInAgain.user?.username === 'desk_tester' && cookie.length > 0,
    JSON.stringify({ status: response.status, user: loggedInAgain.user?.username }),
  );

  check(
    'recommendation settings survive a desktop restart',
    persisted.user.recommendations?.enabled === true &&
      persisted.user.recommendations?.minDays === 14 &&
      persisted.user.recommendations?.minPercent === 60 &&
      persisted.user.recommendations?.maxPercent === 140 &&
      persisted.user.recommendations?.includeNeverVisited === false,
    JSON.stringify(persisted.user?.recommendations),
  );

  // A channel removed from the watchlist stays cached but is skipped by live sync.
  const cachedNightOwlSyncedAt = handle.store.data.channels.night_owl?.lastSyncedAt;
  response = await appRequest('/api/watchlist/night_owl', { method: 'DELETE' });
  const afterRemove = await readJson(response);
  const callsBeforeRemovedSync = twitchCalls.length;
  await wait(15);
  response = await appRequest('/api/sync', { method: 'POST' });
  const afterRemovedSync = await readJson(response);
  const removedSyncStreamCalls = twitchCalls
    .slice(callsBeforeRemovedSync)
    .filter((call) => call.kind === 'helix' && call.path === '/helix/streams');
  const removedSyncLogins = new URLSearchParams(removedSyncStreamCalls.at(-1)?.search || '').getAll('user_login');
  check(
    'sync skips removed channels that are still cached',
    response.status === 200 &&
      afterRemove.removed === 'night_owl' &&
      afterRemove.streamers.every((streamer) => streamer.login !== 'night_owl') &&
      afterRemovedSync.streamers.every((streamer) => streamer.login !== 'night_owl') &&
      Boolean(handle.store.data.channels.night_owl) &&
      handle.store.data.channels.night_owl.lastSyncedAt === cachedNightOwlSyncedAt &&
      removedSyncStreamCalls.length === 1 &&
      removedSyncLogins.includes('cozy_one') &&
      removedSyncLogins.includes('luna_fan') &&
      !removedSyncLogins.includes('night_owl'),
    JSON.stringify({
      status: response.status,
      removed: afterRemove.removed,
      afterRemoveLogins: afterRemove.streamers.map((streamer) => streamer.login),
      afterSyncLogins: afterRemovedSync.streamers.map((streamer) => streamer.login),
      logins: removedSyncLogins,
      calls: removedSyncStreamCalls.length,
      cached: Boolean(handle.store.data.channels.night_owl),
      syncedAt: handle.store.data.channels.night_owl?.lastSyncedAt,
      cachedSyncedAt: cachedNightOwlSyncedAt,
    }),
  );

  // Single add and paste import share the Twitch setup helper and keep the zero-seed avatar fallback.
  response = await appRequest('/api/watchlist', { method: 'POST', body: { channel: 'no_pic_add' } });
  const addedNoPic = await readJson(response);
  check(
    'Twitch single add uses the shared helper with the zero-seed avatar fallback',
    response.status === 201 &&
      addedNoPic.streamer.displayName === 'No Pic Add' &&
      addedNoPic.streamer.avatarUrl === makeAvatar('No Pic Add', 0),
    JSON.stringify({ status: response.status, streamer: addedNoPic.streamer }),
  );
  check(
    'a live session without archive videos teaches the usual start time',
    addedNoPic.streamer.avgStartMinute === 17 * 60 + 30 && addedNoPic.streamer.avgStartSamples === 1,
    JSON.stringify({ minute: addedNoPic.streamer.avgStartMinute, samples: addedNoPic.streamer.avgStartSamples }),
  );
  await appRequest('/api/sync', { method: 'POST' });
  await appRequest('/api/sync', { method: 'POST' });
  const noPicAfterSync = await readJson(await appRequest('/api/watchlist'));
  const noPicStreamer = noPicAfterSync.streamers.find((streamer) => streamer.login === 'no_pic_add');
  check(
    'repeated live syncs do not add duplicate start samples',
    noPicStreamer?.avgStartMinute === 17 * 60 + 30 && noPicStreamer?.avgStartSamples === 1,
    JSON.stringify({ minute: noPicStreamer?.avgStartMinute, samples: noPicStreamer?.avgStartSamples }),
  );

  response = await appRequest('/api/watchlist/import', { method: 'POST', body: { text: 'no_pic_paste' } });
  const pastedNoPic = await readJson(response);
  const pastedStreamer = pastedNoPic.streamers.find((streamer) => streamer.login === 'no_pic_paste');
  check(
    'Twitch paste import uses the shared helper with the zero-seed avatar fallback',
    response.status === 200 &&
      pastedStreamer?.displayName === 'No Pic Paste' &&
      pastedStreamer?.avatarUrl === makeAvatar('No Pic Paste', 0),
    JSON.stringify({ status: response.status, streamer: pastedStreamer }),
  );

  // ---------- Web mode still uses its own public origin ----------
  await handle.close();
  handle = null;
  delete process.env.PUBLIC_URL;
  const webDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ho-web-import-test-'));
  let webHandle = null;
  try {
    webHandle = await startServer({ dev: false, port: 0, host: '127.0.0.1', dataDir: webDataDir });
    const webOrigin = webHandle.url;
    const webMeta = await readJson(await originalFetch(`${webOrigin}/api/meta?origin=${encodeURIComponent('https://web.example.test')}`));
    check(
      'web mode keeps using the public browser origin for its callback',
      /^http:\/\/127\.0\.0\.1:\d+$/.test(webOrigin) &&
        webMeta.desktop === false &&
        webMeta.callbackUrl === 'https://web.example.test/api/twitch/import/callback',
      `${webOrigin} -> ${webMeta.callbackUrl}`,
    );

    const registration = await originalFetch(`${webOrigin}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'web_tester', displayName: 'Web Tester', password: 'super-secret-123', avatarSeed: 5 }),
    });
    const webCookie = (registration.headers.getSetCookie?.() || []).map((entry) => entry.split(';')[0]).find((pair) => pair.startsWith('ho_session=')) || '';
    const webStart = await originalFetch(`${webOrigin}/api/twitch/import/start?origin=${encodeURIComponent('https://web.example.test')}`, {
      headers: { cookie: webCookie },
      redirect: 'manual',
    });
    const webAuthorize = new URL(webStart.headers.get('location') || 'https://invalid.test');
    check(
      'web mode authorize request still uses the browser origin as redirect_uri',
      webStart.status === 302 && webAuthorize.searchParams.get('redirect_uri') === 'https://web.example.test/api/twitch/import/callback',
      webAuthorize.searchParams.get('redirect_uri') || '',
    );

    const unknownWebState = await originalFetch(`${webOrigin}/api/twitch/import/callback?code=whatever&state=not-a-real-state`, {
      redirect: 'manual',
    });
    const unknownWebLocation = unknownWebState.headers.get('location') || '';
    const unknownWebUrl = new URL(unknownWebLocation, webOrigin);
    check(
      'web unknown OAuth state redirects to a relative app URL',
      unknownWebState.status === 302 &&
        unknownWebLocation.startsWith('/?import=error&') &&
        unknownWebUrl.searchParams.get('import') === 'error' &&
        /expired|already used/i.test(unknownWebUrl.searchParams.get('message') || ''),
      `${unknownWebState.status} ${unknownWebLocation}`,
    );

    async function failedLogin(origin, username, forwardedFor) {
      const attempt = await originalFetch(`${origin}/api/auth/login`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(forwardedFor ? { 'x-forwarded-for': forwardedFor } : {}),
        },
        body: JSON.stringify({ username, password: 'wrong-password' }),
      });
      await attempt.arrayBuffer();
      return attempt.status;
    }

    const spoofedStatuses = [];
    for (let i = 0; i < 13; i += 1) {
      spoofedStatuses.push(await failedLogin(webOrigin, 'spoofed_ip', `198.51.100.${i + 1}`));
    }
    check(
      'proxy headers are ignored for sign-in limits by default',
      spoofedStatuses.slice(0, 12).every((status) => status === 401) && spoofedStatuses[12] === 429,
      JSON.stringify(spoofedStatuses),
    );

    process.env.TRUST_PROXY = '1';
    let proxyHandle = null;
    try {
      proxyHandle = await startServer({ dev: false, port: 0, host: '127.0.0.1', dataDir: webDataDir });
      const proxyOrigin = proxyHandle.url;
      const optInStatuses = [];
      for (let i = 0; i < 13; i += 1) {
        optInStatuses.push(await failedLogin(proxyOrigin, 'forwarded_ip', `203.0.113.${i + 1}`));
      }
      check(
        'TRUST_PROXY opt-in uses forwarded client addresses for sign-in limits',
        optInStatuses.every((status) => status === 401),
        JSON.stringify(optInStatuses),
      );
      let repeatStatus = 0;
      for (let i = 0; i < 12; i += 1) {
        repeatStatus = await failedLogin(proxyOrigin, 'forwarded_ip', '203.0.113.1');
      }
      check(
        'TRUST_PROXY opt-in still limits one forwarded address',
        repeatStatus === 429,
        `last status ${repeatStatus}`,
      );
    } finally {
      delete process.env.TRUST_PROXY;
      if (proxyHandle) await proxyHandle.close();
    }

    // The installed desktop app reads keys from a per-user config.env file.
    await webHandle.close();
    webHandle = null;
    delete process.env.TWITCH_CLIENT_ID;
    delete process.env.TWITCH_CLIENT_SECRET;
    const configEnvFile = path.join(webDataDir, 'config.env');
    fs.writeFileSync(configEnvFile, 'TWITCH_CLIENT_ID=envfile-client-id\nTWITCH_CLIENT_SECRET=envfile-client-secret\n');
    handle = await startServer({ ...serverOptions, envFile: configEnvFile });
    const envMeta = await readJson(await originalFetch(`${DESKTOP_ORIGIN}/api/meta?origin=${encodeURIComponent('https://attacker.example')}`));
    check(
      'desktop config.env loads Twitch keys and exposes its file path',
      envMeta.mode === 'twitch' &&
        envMeta.twitchConfigured === true &&
        envMeta.configFile === configEnvFile &&
        envMeta.configFileFound === true &&
        envMeta.twitchClientIdRead === true &&
        envMeta.twitchClientSecretRead === true &&
        envMeta.callbackUrl === DESKTOP_CALLBACK_URL,
      JSON.stringify(envMeta),
    );
    await handle.close();
    handle = null;

    // Windows editors often save UTF-8 with a BOM or UTF-16. Both must still load every key.
    delete process.env.TWITCH_CLIENT_ID;
    delete process.env.TWITCH_CLIENT_SECRET;
    fs.writeFileSync(configEnvFile, '\uFEFFTWITCH_CLIENT_ID=bom-client-id\r\nTWITCH_CLIENT_SECRET=bom-client-secret\r\n', 'utf8');
    handle = await startServer({ ...serverOptions, envFile: configEnvFile });
    const bomMeta = await readJson(await originalFetch(`${DESKTOP_ORIGIN}/api/meta`));
    check(
      'config.env saved as UTF-8 with a BOM still turns on live Twitch mode',
      bomMeta.mode === 'twitch' &&
        bomMeta.twitchConfigured === true &&
        process.env.TWITCH_CLIENT_ID === 'bom-client-id' &&
        process.env.TWITCH_CLIENT_SECRET === 'bom-client-secret',
      JSON.stringify({ mode: bomMeta.mode, configured: bomMeta.twitchConfigured, id: process.env.TWITCH_CLIENT_ID }),
    );
    await handle.close();
    handle = null;

    delete process.env.TWITCH_CLIENT_ID;
    delete process.env.TWITCH_CLIENT_SECRET;
    const utf16Config = Buffer.concat([
      Buffer.from([0xff, 0xfe]),
      Buffer.from('TWITCH_CLIENT_ID=utf16-client-id\r\nTWITCH_CLIENT_SECRET=utf16-client-secret\r\n', 'utf16le'),
    ]);
    fs.writeFileSync(configEnvFile, utf16Config);
    handle = await startServer({ ...serverOptions, envFile: configEnvFile });
    const utf16Meta = await readJson(await originalFetch(`${DESKTOP_ORIGIN}/api/meta`));
    check(
      'config.env saved as UTF-16 still turns on live Twitch mode',
      utf16Meta.mode === 'twitch' &&
        utf16Meta.twitchConfigured === true &&
        process.env.TWITCH_CLIENT_ID === 'utf16-client-id' &&
        process.env.TWITCH_CLIENT_SECRET === 'utf16-client-secret',
      JSON.stringify({ mode: utf16Meta.mode, configured: utf16Meta.twitchConfigured, id: process.env.TWITCH_CLIENT_ID }),
    );
    await handle.close();
    handle = null;

    process.env.TWITCH_CLIENT_ID = 'host-client-id';
    process.env.TWITCH_CLIENT_SECRET = 'host-client-secret';
    fs.writeFileSync(configEnvFile, 'TWITCH_CLIENT_ID=file-client-id\nTWITCH_CLIENT_SECRET=file-client-secret\n');
    handle = await startServer({ ...serverOptions, envFile: configEnvFile });
    const hostMeta = await readJson(await originalFetch(`${DESKTOP_ORIGIN}/api/meta`));
    check(
      'host environment keys win over config.env',
      hostMeta.mode === 'twitch' && process.env.TWITCH_CLIENT_ID === 'host-client-id' && process.env.TWITCH_CLIENT_SECRET === 'host-client-secret',
      process.env.TWITCH_CLIENT_ID,
    );
    await handle.close();
    handle = null;

    delete process.env.TWITCH_CLIENT_ID;
    delete process.env.TWITCH_CLIENT_SECRET;
    const missingConfigFile = path.join(webDataDir, 'missing-config.env');
    handle = await startServer({ ...serverOptions, envFile: missingConfigFile });
    const missingMeta = await readJson(await originalFetch(`${DESKTOP_ORIGIN}/api/meta`));
    check(
      'a missing config.env is reported as not found with both keys missing',
      missingMeta.mode === 'demo' &&
        missingMeta.twitchConfigured === false &&
        missingMeta.configFileFound === false &&
        missingMeta.twitchClientIdRead === false &&
        missingMeta.twitchClientSecretRead === false &&
        missingMeta.configFile === missingConfigFile,
      JSON.stringify(missingMeta),
    );
    fs.writeFileSync(missingConfigFile, '');
    const liveMeta = await readJson(await originalFetch(`${DESKTOP_ORIGIN}/api/meta`));
    check(
      'a created config.env is found without restarting the server',
      liveMeta.configFileFound === true &&
        liveMeta.twitchConfigured === false &&
        liveMeta.configFile === missingConfigFile,
      JSON.stringify(liveMeta),
    );
    await handle.close();
    handle = null;

    fs.writeFileSync(configEnvFile, 'TWITCH_CLIENT_ID=only-client-id\n');
    handle = await startServer({ ...serverOptions, envFile: configEnvFile });
    const partialMeta = await readJson(await originalFetch(`${DESKTOP_ORIGIN}/api/meta`));
    check(
      'a config.env with one key reports which key was read',
      partialMeta.mode === 'demo' &&
        partialMeta.twitchConfigured === false &&
        partialMeta.configFileFound === true &&
        partialMeta.twitchClientIdRead === true &&
        partialMeta.twitchClientSecretRead === false,
      JSON.stringify(partialMeta),
    );
  } finally {
    if (webHandle) await webHandle.close();
    fs.rmSync(webDataDir, { recursive: true, force: true });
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

console.log(failures.length === 0 ? `\nAll ${passed} desktop import checks passed.` : `\n${failures.length} check(s) failed, ${passed} passed.`);
process.exit(failures.length === 0 ? 0 : 1);
