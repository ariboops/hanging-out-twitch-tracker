import { subscribeToStreamEvents } from './eventsub.mjs';

const HELIX_BASE = 'https://api.twitch.tv/helix';
const TOKEN_URL = 'https://id.twitch.tv/oauth2/token';
const AUTHORIZE_URL = 'https://id.twitch.tv/oauth2/authorize';

export function twitchKeyState() {
  return {
    clientId: Boolean(String(process.env.TWITCH_CLIENT_ID || '').trim()),
    clientSecret: Boolean(String(process.env.TWITCH_CLIENT_SECRET || '').trim()),
  };
}

export function twitchConfigured() {
  const keys = twitchKeyState();
  return keys.clientId && keys.clientSecret;
}

let cachedAppToken = null;

async function requestToken(force = false) {
  if (!force && cachedAppToken && cachedAppToken.expiresAt > Date.now() + 60_000) {
    return cachedAppToken.token;
  }
  const params = new URLSearchParams({
    client_id: process.env.TWITCH_CLIENT_ID,
    client_secret: process.env.TWITCH_CLIENT_SECRET,
    grant_type: 'client_credentials',
  });
  const response = await fetch(`${TOKEN_URL}?${params.toString()}`, {
    method: 'POST',
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Could not get a Twitch app token (${response.status}): ${body.slice(0, 160)}`);
  }
  const data = await response.json();
  cachedAppToken = {
    token: data.access_token,
    expiresAt: Date.now() + Number(data.expires_in || 3600) * 1000,
  };
  return cachedAppToken.token;
}

export async function helix(path, { query = {}, userToken = null, retry = true } = {}) {
  const url = new URL(`${HELIX_BASE}${path}`);
  for (const [key, value] of Object.entries(query)) {
    if (value == null) continue;
    if (Array.isArray(value)) {
      value.forEach((item) => url.searchParams.append(key, String(item)));
    } else {
      url.searchParams.append(key, String(value));
    }
  }
  const token = userToken || (await requestToken());
  const response = await fetch(url, {
    headers: {
      'Client-Id': process.env.TWITCH_CLIENT_ID,
      Authorization: `Bearer ${token}`,
    },
    signal: AbortSignal.timeout(12_000),
  });

  if (response.status === 401 && !userToken && retry) {
    cachedAppToken = null;
    await requestToken(true);
    return helix(path, { query, userToken: null, retry: false });
  }
  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Twitch API ${response.status} on ${path}: ${body.slice(0, 200)}`);
  }
  return response.json();
}

export function buildAuthorizeUrl({ redirectUri, state }) {
  const params = new URLSearchParams({
    client_id: process.env.TWITCH_CLIENT_ID,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'user:read:follows',
    state,
  });
  return `${AUTHORIZE_URL}?${params.toString()}`;
}

export async function exchangeCode({ code, redirectUri }) {
  const body = new URLSearchParams({
    client_id: process.env.TWITCH_CLIENT_ID,
    client_secret: process.env.TWITCH_CLIENT_SECRET,
    code,
    grant_type: 'authorization_code',
    redirect_uri: redirectUri,
  });
  const response = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Twitch sign-in failed (${response.status}): ${text.slice(0, 160)}`);
  }
  return response.json();
}

export async function fetchUserByLogin(login) {
  const data = await helix('/users', { query: { login } });
  return data.data?.[0] || null;
}

/** Fetch up to 100 users per call and return a Map keyed by lowercase login. */
export async function fetchUsersByLogins(logins) {
  const result = new Map();
  const unique = [...new Set(logins.map((login) => login.toLowerCase()))];
  for (let i = 0; i < unique.length; i += 100) {
    const chunk = unique.slice(i, i + 100);
    const data = await helix('/users', { query: { login: chunk } });
    for (const user of data.data || []) {
      result.set(user.login.toLowerCase(), user);
    }
  }
  return result;
}

/** Fetch live streams for up to 100 logins per call and return a Map keyed by login. */
export async function fetchLiveStreams(logins) {
  const result = new Map();
  const unique = [...new Set(logins.map((login) => login.toLowerCase()))];
  for (let i = 0; i < unique.length; i += 100) {
    const chunk = unique.slice(i, i + 100);
    const data = await helix('/streams', { query: { user_login: chunk, first: 100 } });
    for (const stream of data.data || []) {
      result.set(stream.user_login.toLowerCase(), stream);
    }
  }
  return result;
}

export function parseTwitchDuration(value) {
  if (typeof value !== 'string') return 0;
  const match = value.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/);
  if (!match) return 0;
  const [, hours = '0', minutes = '0', seconds = '0'] = match;
  return Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds);
}

/** Circular mean of minute-of-day values (UTC minutes, 0 to 1439). Handles streams near midnight. */
export function averageMinuteOfDay(minutes) {
  const values = (minutes || []).filter((value) => Number.isFinite(value) && value >= 0 && value < 1440);
  if (values.length === 0) return null;
  let sin = 0;
  let cos = 0;
  for (const value of values) {
    const angle = (value / 1440) * 2 * Math.PI;
    sin += Math.sin(angle);
    cos += Math.cos(angle);
  }
  let angle = Math.atan2(sin, cos);
  if (angle < 0) angle += 2 * Math.PI;
  return Math.round((angle / (2 * Math.PI)) * 1440) % 1440;
}

/** Average length and usual start time of the most recent archived streams (VODs). */
export async function fetchAverageSeconds(userId) {
  const data = await helix('/videos', {
    query: { user_id: userId, type: 'archive', sort: 'time', first: 20 },
  });
  const videos = data.data || [];
  const samples = [];
  const startMinutes = [];
  for (const video of videos) {
    const seconds = parseTwitchDuration(video.duration);
    if (seconds < 120 || seconds > 48 * 3600) continue;
    samples.push(seconds);
    const started = Date.parse(video.created_at || video.published_at || '');
    if (Number.isFinite(started)) startMinutes.push(Math.floor(started / 60_000) % 1440);
  }
  const avgStartMinute = averageMinuteOfDay(startMinutes);
  if (samples.length === 0) return { avgSeconds: 0, samples: 0, avgStartMinute: null, startSamples: 0 };
  const total = samples.reduce((sum, seconds) => sum + seconds, 0);
  return {
    avgSeconds: Math.round(total / samples.length),
    samples: samples.length,
    avgStartMinute,
    startSamples: avgStartMinute === null ? 0 : startMinutes.length,
  };
}

/** Subscribe to stream.online and stream.offline for one channel over an EventSub WebSocket session. */
export async function subscribeStreamEvents(sessionId, broadcasterId) {
  const token = await requestToken();
  return subscribeToStreamEvents({ token, sessionId, broadcasterId });
}

async function fetchFollowedPages(path, { userId, accessToken, maxPages }) {
  const all = [];
  let cursor = null;
  for (let page = 0; page < maxPages; page += 1) {
    const data = await helix(path, {
      query: { user_id: userId, first: 100, after: cursor },
      userToken: accessToken,
    });
    all.push(...(data.data || []));
    cursor = data.pagination?.cursor || null;
    if (!cursor) break;
  }
  return all;
}

export function fetchFollowedChannels({ userId, accessToken }) {
  return fetchFollowedPages('/channels/followed', { userId, accessToken, maxPages: 30 });
}

export function fetchFollowedStreams({ userId, accessToken }) {
  return fetchFollowedPages('/streams/followed', { userId, accessToken, maxPages: 10 });
}
