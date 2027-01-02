import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import bcrypt from 'bcryptjs';
import { Store, createDemoDb, emptyDb } from './store.mjs';
import { makeAvatar, AVATAR_SEED_COUNT } from '../shared/avatars.mjs';
import { publicUser, serializeStreamer, serializeStreamers } from '../shared/payload.mjs';
import { NICKNAME_MAX, normalizeNickname, streamerLabel } from '../shared/nickname.mjs';
import { lurkCapacity, lurkSlotsForHangout, normalizeLurks } from '../shared/lurks.mjs';
import {
  HISTORY_LIMIT,
  HISTORY_RETENTION_DAYS,
  appendHistory,
  historyLog,
  normalizeRecapRange,
  RECAP_RANGES,
  weeklyWrap,
} from '../shared/recap.mjs';
import {
  editStreamStreak,
  missLiveStream,
  normalizeStreamStreak,
  resetStreamStreak,
  validateStreakCounts,
  watchLiveStream,
} from '../shared/streaks.mjs';
import { checkForUpdate, readBakedUpdateFeed, resolveUpdateFeedUrl } from './update.mjs';
import { createEventSubClient } from './eventsub.mjs';
import {
  DEFAULT_RECOMMENDATION_SETTINGS,
  validateRecommendationSettingsPatch,
} from '../shared/recommend-settings.mjs';
import { DEFAULT_THEME, THEME_IDS } from '../shared/themes.mjs';
import * as twitch from './twitch.mjs';
import { emailConfigured, sendPasswordResetEmail } from './email.mjs';
import desktopConfig from '../shared/desktop-config.cjs';

const { TWITCH_CALLBACK_PATH } = desktopConfig;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

const SESSION_COOKIE = 'ho_session';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const LOGIN_WINDOW_MS = 10 * 60 * 1000;
const MAX_LOGIN_ATTEMPTS = 12;
const TWITCH_SYNC_INTERVAL_MS = 20_000;
const MAX_TEXT_IMPORT = 500;
const UNDO_WINDOW_MS = 5 * 60 * 1000;
const MAX_UNDO_STEPS = 10;
const UPDATE_CACHE_MS = 10 * 60 * 1000;
const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000;
const RESET_WINDOW_MS = 15 * 60 * 1000;
const MAX_RESET_REQUESTS = 10;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const EMAIL_MAX = 254;

function makeRecoveryCode() {
  const bytes = crypto.randomBytes(12);
  let code = '';
  for (let i = 0; i < 12; i += 1) code += RECOVERY_ALPHABET[bytes[i] % RECOVERY_ALPHABET.length];
  return `${code.slice(0, 4)}-${code.slice(4, 8)}-${code.slice(8)}`;
}

function normalizeRecoveryCode(value) {
  return String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/** Empty string for a blank email, lowercase address when valid, or null when invalid. */
function normalizeEmail(value) {
  if (value == null) return '';
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  if (!email) return '';
  if (email.length > EMAIL_MAX || !EMAIL_RE.test(email)) return null;
  return email;
}

const USERNAME_RE = /^[a-zA-Z0-9_]{3,20}$/;
const DISPLAY_NAME_MAX = 40;

/** Read a config file as text, accepting UTF-8 with or without a BOM and UTF-16 with a BOM. */
function readEnvFileText(envFile) {
  const buffer = fs.readFileSync(envFile);
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    return buffer.subarray(2).toString('utf16le');
  }
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    const body = Buffer.from(buffer.subarray(2));
    body.swap16();
    return body.toString('utf16le');
  }
  return buffer.toString('utf8').replace(/^\uFEFF/, '');
}

function loadEnvFile(envFile) {
  if (!envFile || !fs.existsSync(envFile)) return;
  try {
    // Parse the text directly so a BOM or UTF-16 save (common on Windows) still loads every key.
    const values = parseEnv(readEnvFileText(envFile));
    for (const [key, value] of Object.entries(values)) {
      // Variables already set in the host environment take precedence, as with process.loadEnvFile.
      if (process.env[key] === undefined) process.env[key] = value;
    }
  } catch (error) {
    console.warn(`Could not load ${path.basename(envFile)}:`, error.message);
  }
}

function loadDotEnv(extraEnvFile = null) {
  const projectEnvFile = path.join(ROOT_DIR, '.env');
  loadEnvFile(projectEnvFile);
  if (extraEnvFile && path.resolve(extraEnvFile) !== projectEnvFile) {
    loadEnvFile(path.resolve(extraEnvFile));
  }
}

function mode() {
  return twitch.twitchConfigured() ? 'twitch' : 'demo';
}

function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function assertPassword(password) {
  if (password.length < 8) throw httpError(400, 'Passwords need at least 8 characters.');
  if (Buffer.byteLength(password, 'utf8') > 72) {
    throw httpError(400, 'That password is too long. Use 72 characters or fewer.');
  }
}

/** Accept only a plain http(s) origin such as http://localhost:43117 or https://app.example.com. */
function cleanOrigin(value) {
  if (typeof value !== 'string' || !value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) return null;
    return url.origin;
  } catch {
    return null;
  }
}

function configuredPublicOrigin() {
  return (process.env.PUBLIC_URL || '').trim().replace(/\/+$/, '');
}

/** Express ignores proxy headers unless the operator sets TRUST_PROXY to a hop count. */
function trustProxyHops() {
  const raw = String(process.env.TRUST_PROXY || '').trim();
  if (!raw || raw.toLowerCase() === 'false') return 0;
  if (!/^\d+$/.test(raw)) {
    console.warn(`Ignoring invalid TRUST_PROXY value "${raw}". Use a whole number of proxy hops, such as 1.`);
    return 0;
  }
  return Number(raw);
}

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function parseCookies(header) {
  const cookies = {};
  for (const chunk of String(header || '').split(';')) {
    const index = chunk.indexOf('=');
    if (index < 0) continue;
    const key = chunk.slice(0, index).trim();
    const value = chunk.slice(index + 1).trim();
    if (!key) continue;
    try {
      cookies[key] = decodeURIComponent(value);
    } catch {
      cookies[key] = value;
    }
  }
  return cookies;
}

function parseChannelInput(value) {
  if (typeof value !== 'string') return null;
  let text = value.trim();
  if (!text) return null;
  text = text.replace(/^@/, '');
  text = text.replace(/^https?:\/\//i, '');
  text = text.replace(/^(www\.)?twitch\.tv\//i, '');
  text = text.split(/[/?#]/)[0];
  if (!/^[a-zA-Z0-9_]{2,25}$/.test(text)) return null;
  return text.toLowerCase();
}

function displayNameForInput(value, login) {
  let text = String(value || '').trim().replace(/^@/, '');
  if (/^https?:\/\//i.test(text) || /^(www\.)?twitch\.tv\//i.test(text)) {
    text = text.replace(/^https?:\/\//i, '').replace(/^(www\.)?twitch\.tv\//i, '');
    text = text.split(/[/?#]/)[0];
  }
  if (/^[a-zA-Z0-9_]{2,25}$/.test(text)) return text;
  return login;
}

function clampSeed(value, fallback = 0) {
  const number = Number(value);
  if (!Number.isInteger(number)) return fallback;
  return ((number % AVATAR_SEED_COUNT) + AVATAR_SEED_COUNT) % AVATAR_SEED_COUNT;
}

function asTrimmed(value, max) {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, max + 1);
}

/** Name shown in undo labels and demo messages for a watchlist item. */
function watchItemLabel(item, channel) {
  return streamerLabel({ displayName: channel?.displayName || item?.login || '', nickname: item?.nickname });
}

/** Active lurk slots whose streamers are still on the watchlist. */
function activeLurks(user) {
  const watched = new Set((user.watchlist || []).map((item) => item.login));
  return normalizeLurks(user.lurks).map((slot) => (slot && watched.has(slot.login) ? slot : null));
}

function newChannel(login, { displayName, avatarSeed = 0 } = {}) {
  const name = displayName || login;
  return {
    login,
    displayName: name,
    avatarUrl: makeAvatar(name, avatarSeed),
    twitchId: null,
    isLive: false,
    liveStartedAt: null,
    liveTitle: null,
    gameName: null,
    viewerCount: 0,
    avgSeconds: 0,
    avgSamples: 0,
    avgStartMinute: null,
    avgStartSamples: 0,
    avgStartFromArchive: false,
    avgStartSampleFor: null,
    isDemo: mode() === 'demo',
    lastSyncedAt: null,
  };
}

function payloadFor(db, user) {
  const hasHangout =
    user.hangout && user.watchlist.some((item) => item.login === user.hangout.login) ? user.hangout : null;
  return {
    streamers: serializeStreamers(db.channels, user.watchlist),
    hangout: hasHangout,
    lurks: activeLurks(user),
    user: publicUser(user),
    weeklyRecap: weeklyWrap(user.history, Date.now(), { range: normalizeRecapRange(user.recapRange) }),
    mode: mode(),
  };
}

/** Fold an observed live start time into the usual start time, once per distinct stream start. */
function foldLiveStart(channel, startedAt) {
  if (!startedAt || channel.avgStartFromArchive) return false;
  if (channel.avgStartSampleFor === startedAt) return false;
  const parsed = Date.parse(startedAt);
  if (!Number.isFinite(parsed)) return false;
  const minute = Math.floor(parsed / 60_000) % 1440;
  const samples =
    Number.isInteger(channel.avgStartSamples) && channel.avgStartSamples > 0 && Number.isInteger(channel.avgStartMinute)
      ? channel.avgStartSamples
      : 0;
  let merged = minute;
  if (samples > 0) {
    const toAngle = (value) => (value / 1440) * 2 * Math.PI;
    const sin = Math.sin(toAngle(channel.avgStartMinute)) * samples + Math.sin(toAngle(minute));
    const cos = Math.cos(toAngle(channel.avgStartMinute)) * samples + Math.cos(toAngle(minute));
    let angle = Math.atan2(sin, cos);
    if (angle < 0) angle += 2 * Math.PI;
    merged = Math.round((angle / (2 * Math.PI)) * 1440) % 1440;
  }
  channel.avgStartMinute = merged;
  channel.avgStartSamples = Math.min(samples + 1, 50);
  channel.avgStartSampleFor = startedAt;
  return true;
}

/**
 * Apply one Twitch stream snapshot to a cached channel.
 * liveChanged is true only when the channel flips live/offline or gets a new start time.
 * endedStartedAt is the start time of a live stream that just ended or was replaced.
 */
function applyStreamSnapshot(channel, stream, nowMs) {
  if (stream) {
    const startedAt = typeof stream.started_at === 'string' && stream.started_at ? stream.started_at : null;
    const wasLive = Boolean(channel.isLive);
    const previousStartedAt = channel.liveStartedAt || null;
    if (startedAt) channel.liveStartedAt = startedAt;
    else if (!channel.liveStartedAt) channel.liveStartedAt = new Date(nowMs).toISOString();
    channel.isLive = true;
    channel.liveTitle = stream.title || null;
    channel.gameName = stream.game_name || null;
    channel.viewerCount = Number(stream.viewer_count || 0);
    const startTouched = foldLiveStart(channel, startedAt);
    return {
      changed: true,
      liveChanged: !wasLive || previousStartedAt !== channel.liveStartedAt,
      startTouched,
      endedStartedAt: wasLive && previousStartedAt && previousStartedAt !== channel.liveStartedAt ? previousStartedAt : null,
    };
  }
  if (channel.isLive) {
    const endedStartedAt = typeof channel.liveStartedAt === 'string' && channel.liveStartedAt ? channel.liveStartedAt : null;
    const started = Date.parse(channel.liveStartedAt || '');
    const durationSeconds = Math.round((nowMs - started) / 1000);
    if (Number.isFinite(durationSeconds) && durationSeconds >= 60 && durationSeconds <= 48 * 3600) {
      const samples = channel.avgSamples || 0;
      const average = channel.avgSeconds || 0;
      channel.avgSeconds = Math.round((average * samples + durationSeconds) / (samples + 1));
      channel.avgSamples = samples + 1;
    }
    channel.isLive = false;
    channel.liveStartedAt = null;
    channel.liveTitle = null;
    channel.gameName = null;
    channel.viewerCount = 0;
    return { changed: true, liveChanged: true, startTouched: false, endedStartedAt };
  }
  return { changed: false, liveChanged: false, startTouched: false, endedStartedAt: null };
}

/** Build API routes. Frontend and error middleware are attached in startServer(). */
function buildApi(app, store, runtime) {
  const db = () => store.data;
  const undoSnapshots = new Map();

  /**
   * Origin for password reset links. The desktop app has one fixed origin. For the web app, use
   * PUBLIC_URL, or a loopback host for local use. Other hosts are rejected so a forged Host header
   * cannot send a reset token to another site.
   */
  function resetLinkOrigin(req) {
    if (runtime.desktopOrigin) return runtime.desktopOrigin;
    if (configuredPublicOrigin()) return configuredPublicOrigin();
    const host = req.get('host') || '';
    return /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host) ? `${req.protocol}://${host}` : null;
  }

  /**
   * Desktop: always the fixed localhost origin.
   * Web: PUBLIC_URL, then the origin the browser told us it is on (needed behind some proxies).
   */
  function getImportOrigin(req) {
    if (runtime.desktopOrigin) return runtime.desktopOrigin;
    return (
      configuredPublicOrigin() ||
      cleanOrigin(typeof req.query.origin === 'string' ? req.query.origin : '') ||
      `${req.protocol}://${req.get('host')}`
    );
  }

  function demoAvailable() {
    return mode() === 'demo' && db().users.some((user) => user.isDemo);
  }

  function currentUser(req) {
    const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    if (!token) return null;
    const hash = sha256(token);
    const session = db().sessions[hash];
    if (!session) return null;
    if (session.expiresAt < Date.now()) {
      delete db().sessions[hash];
      store.save();
      return null;
    }
    const user = db().users.find((candidate) => candidate.id === session.userId) || null;
    // Demo accounts are only for demo mode. Once Twitch keys are active, require a real sign-in.
    if (!user || (user.isDemo && mode() === 'twitch')) return null;
    return user;
  }

  function requireAuth(req, res, next) {
    const user = currentUser(req);
    if (!user) {
      res.status(401).json({ error: 'Please sign in again.' });
      return;
    }
    req.user = user;
    next();
  }

  function startSession(res, userId) {
    const token = crypto.randomBytes(32).toString('hex');
    db().sessions[sha256(token)] = {
      userId,
      expiresAt: Date.now() + SESSION_TTL_MS,
      createdAt: Date.now(),
    };
    // Clean up expired sessions whenever a new one is made.
    for (const [hash, session] of Object.entries(db().sessions)) {
      if (session.expiresAt < Date.now()) delete db().sessions[hash];
    }
    store.save();
    res.cookie(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      // The desktop server is always plain HTTP on localhost, even if a web .env sets this flag.
      secure: runtime.desktopOrigin ? false : process.env.COOKIE_SECURE === 'true',
      maxAge: SESSION_TTL_MS,
      path: '/',
    });
  }

  function authKey(req, username) {
    return `${req.ip || 'unknown'}|${String(username || '').toLowerCase()}`;
  }

  function rateLimiter(limit, windowMs) {
    const hits = new Map();
    const recent = (key) => {
      const now = Date.now();
      const list = (hits.get(key) || []).filter((time) => now - time < windowMs);
      if (list.length === 0) hits.delete(key);
      else hits.set(key, list);
      return list;
    };
    return {
      blocked: (key) => recent(key).length >= limit,
      note: (key) => hits.set(key, [...recent(key), Date.now()].slice(-limit)),
      clear: (key) => hits.delete(key),
    };
  }
  const loginLimiter = rateLimiter(MAX_LOGIN_ATTEMPTS, LOGIN_WINDOW_MS);
  const resetLimiter = rateLimiter(MAX_RESET_REQUESTS, RESET_WINDOW_MS);

  function findUserByIdentifier(identifier) {
    const needle = String(identifier || '').trim().toLowerCase();
    if (!needle) return null;
    return (
      db().users.find(
        (user) => !user.isDemo && (user.username === needle || (user.email && user.email.toLowerCase() === needle)),
      ) || null
    );
  }

  function emailInUse(email, exceptUserId) {
    return db().users.some(
      (user) =>
        !user.isDemo && user.id !== exceptUserId && Boolean(user.email) && user.email.toLowerCase() === email,
    );
  }

  function clearPasswordResets(userId) {
    for (const [hash, reset] of Object.entries(db().passwordResets)) {
      if (reset.userId === userId) delete db().passwordResets[hash];
    }
  }

  /** Set a new password, sign the user in, and retire old sessions, codes and reset links. */
  function completePasswordReset(user, newPassword, res) {
    user.passwordHash = bcrypt.hashSync(newPassword, 10);
    user.recoveryCodeHash = null;
    clearPasswordResets(user.id);
    for (const [hash, session] of Object.entries(db().sessions)) {
      if (session.userId === user.id) delete db().sessions[hash];
    }
    undoSnapshots.delete(user.id);
    startSession(res, user.id);
    res.json({ user: publicUser(user) });
  }

  function findItem(user, login) {
    return user.watchlist.find((item) => item.login === login);
  }

  /** Count one live stream for a watchlist item. Returns true when the streak changed. */
  function countLiveStream(item, channel, nowIso) {
    if (!channel.isLive) return false;
    const before = normalizeStreamStreak(item.streamStreak);
    const after = watchLiveStream(before, channel.liveStartedAt || nowIso);
    if (
      after.current === before.current &&
      after.best === before.best &&
      after.lastStreamAt === before.lastStreamAt
    ) {
      return false;
    }
    item.streamStreak = after;
    return true;
  }

  /** Reset a friend's stream streak when a live stream ends and the user did not press Watch or Lurk during it. */
  function noteStreamEnded(login, endedStartedAt) {
    if (!endedStartedAt) return false;
    let changed = false;
    for (const user of db().users) {
      for (const item of user.watchlist) {
        if (item.login !== login) continue;
        const before = normalizeStreamStreak(item.streamStreak);
        const after = missLiveStream(before, endedStartedAt);
        if (after.current !== before.current) {
          item.streamStreak = after;
          changed = true;
        }
      }
    }
    return changed;
  }

  function noteHistory(user, type, login, atMs) {
    user.history = appendHistory(user.history, { type, login, at: new Date(atMs).toISOString() }, atMs);
  }

  function streamerActionResponse(user, channel, item, nowMs = Date.now()) {
    return {
      streamer: serializeStreamer(channel, item),
      undo: currentUndo(user.id),
      weeklyRecap: weeklyWrap(user.history, nowMs, { range: normalizeRecapRange(user.recapRange) }),
    };
  }

  function refreshLiveSubscriptions() {
    runtime.refreshEventSub?.();
  }

  /** Return one user's active undo stack, dropping expired snapshots first. */
  function activeUndoStack(userId, now = Date.now()) {
    const stack = undoSnapshots.get(userId);
    if (!stack) return null;
    const active = stack.filter((snapshot) => snapshot.expiresAt > now);
    if (active.length === 0) {
      undoSnapshots.delete(userId);
      return null;
    }
    if (active.length !== stack.length) undoSnapshots.set(userId, active);
    return active;
  }

  /** Keep the latest short-lived watchlist snapshots per user, up to 10 steps. */
  function rememberUndo(user, label) {
    const now = Date.now();
    for (const userId of undoSnapshots.keys()) activeUndoStack(userId, now);
    const snapshot = {
      label,
      watchlist: user.watchlist.map((item) => ({ ...item })),
      hangout: user.hangout ? { ...user.hangout } : null,
      lurks: normalizeLurks(user.lurks),
      history: Array.isArray(user.history) ? user.history.map((entry) => ({ ...entry })) : [],
      expiresAt: now + UNDO_WINDOW_MS,
    };
    const stack = activeUndoStack(user.id, now) || [];
    stack.push(snapshot);
    if (stack.length > MAX_UNDO_STEPS) stack.splice(0, stack.length - MAX_UNDO_STEPS);
    undoSnapshots.set(user.id, stack);
    return snapshot;
  }

  function currentUndo(userId) {
    const stack = activeUndoStack(userId);
    if (!stack) return null;
    return { label: stack[stack.length - 1].label };
  }

  function liveSyncStatus() {
    if (!twitch.twitchConfigured()) return null;
    return {
      lastSyncedAt: runtime.lastTwitchSyncAt ? new Date(runtime.lastTwitchSyncAt).toISOString() : null,
      failed: Boolean(runtime.twitchSyncError),
    };
  }

  function payloadWithUndo(user) {
    return { ...payloadFor(db(), user), liveSync: liveSyncStatus(), undo: currentUndo(user.id) };
  }

  /** Record one snapshot only when a bulk change actually adds or updates someone. */
  function trackImportUndo(user, verb = 'Imported') {
    let snapshot = null;
    return {
      markAdded() {
        if (!snapshot) snapshot = rememberUndo(user, `${verb} channels`);
      },
      finish(addedCount) {
        if (snapshot) snapshot.label = `${verb} ${addedCount} channel${addedCount === 1 ? '' : 's'}`;
      },
    };
  }

  /**
   * Create or refresh a channel from Twitch data so every Twitch path stores the same shape.
   * A missing liveStream leaves the current live state alone; pass null to mark it offline.
   */
  function upsertTwitchChannel(
    login,
    { twitchId = null, displayName, avatarUrl = null, avatarSeed = 0, liveStream, syncedAt = null } = {},
  ) {
    let channel = db().channels[login];
    if (!channel || channel.isDemo) {
      channel = newChannel(login, { displayName });
      db().channels[login] = channel;
    }
    channel.twitchId = twitchId;
    channel.displayName = displayName || login;
    channel.avatarUrl = avatarUrl || makeAvatar(channel.displayName, avatarSeed);
    channel.isDemo = false;
    if (liveStream !== undefined) {
      const nowMs = syncedAt ? Date.parse(syncedAt) : Date.now();
      const result = applyStreamSnapshot(channel, liveStream, Number.isFinite(nowMs) ? nowMs : Date.now());
      if (result.endedStartedAt) noteStreamEnded(channel.login, result.endedStartedAt);
    }
    if (syncedAt) channel.lastSyncedAt = syncedAt;
    return channel;
  }

  async function syncRealChannels({ force = false } = {}) {
    if (!twitch.twitchConfigured()) return;
    if (!force && Date.now() - runtime.lastTwitchSyncAt < TWITCH_SYNC_INTERVAL_MS) return;
    if (runtime.syncPromise) return runtime.syncPromise;

    runtime.syncPromise = (async () => {
      // Only refresh channels that are still on someone's watchlist. Removed channels stay cached
      // in the store, but they should not keep using Twitch requests.
      const watchedLogins = new Set();
      const realUserLogins = new Set();
      for (const user of db().users) {
        for (const item of user.watchlist) watchedLogins.add(item.login);
        if (!user.isDemo) {
          for (const item of user.watchlist) realUserLogins.add(item.login);
        }
      }
      let changed = false;

      // Channels added while the app had no Twitch keys are stored as demo placeholders.
      // Once keys are added, turn them into real channels so live refresh starts working.
      const staleDemoLogins = [...realUserLogins].filter((login) => db().channels[login]?.isDemo);
      let upgradedDemoChannels = false;
      if (staleDemoLogins.length > 0) {
        const profiles = await twitch.fetchUsersByLogins(staleDemoLogins);
        for (const login of staleDemoLogins) {
          const previous = db().channels[login];
          const profile = profiles.get(login.toLowerCase());
          const displayName = profile?.display_name || previous?.displayName || login;
          const channel = newChannel(login, { displayName });
          if (profile) {
            channel.twitchId = profile.id;
            channel.displayName = displayName;
            channel.avatarUrl = profile.profile_image_url || channel.avatarUrl;
          }
          db().channels[login] = channel;
        }
        changed = true;
        upgradedDemoChannels = true;
      }

      const realChannels = Object.values(db().channels).filter(
        (channel) => !channel.isDemo && watchedLogins.has(channel.login),
      );
      if (realChannels.length === 0) {
        runtime.lastTwitchSyncAt = Date.now();
        runtime.twitchSyncError = null;
        if (changed) store.save();
        if (upgradedDemoChannels) refreshLiveSubscriptions();
        return;
      }
      const logins = realChannels.map((channel) => channel.login);
      const streamMap = await twitch.fetchLiveStreams(logins);
      const nowMs = Date.now();
      let liveChanged = false;
      let streaksChanged = false;
      for (const channel of realChannels) {
        const result = applyStreamSnapshot(channel, streamMap.get(channel.login) || null, nowMs);
        if (result.changed) changed = true;
        if (result.liveChanged) liveChanged = true;
        if (result.endedStartedAt && noteStreamEnded(channel.login, result.endedStartedAt)) streaksChanged = true;
        channel.lastSyncedAt = new Date(nowMs).toISOString();
      }
      runtime.lastTwitchSyncAt = nowMs;
      runtime.twitchSyncError = null;
      if (changed || streaksChanged) store.save();
      if (upgradedDemoChannels) refreshLiveSubscriptions();
      // Push only real live transitions. Repeated refreshes stay quiet, so clients do not loop.
      if (liveChanged) runtime.broadcastLiveChanged?.();
    })();

    try {
      await runtime.syncPromise;
    } catch (error) {
      runtime.twitchSyncError = error.message || 'Live refresh failed';
      throw error;
    } finally {
      runtime.syncPromise = null;
    }
  }

  function enqueueAverageEnrichment(logins) {
    if (!twitch.twitchConfigured()) return;
    for (const login of logins) {
      if (runtime.avgAttempted.has(login)) continue;
      const channel = db().channels[login];
      if (!channel || channel.isDemo || !channel.twitchId) continue;
      if (channel.avgSamples > 0 && channel.avgStartFromArchive) continue;
      runtime.avgAttempted.add(login);
      runtime.avgQueue.push(login);
    }
    if (runtime.avgWorkerRunning) return;
    runtime.avgWorkerRunning = true;

    (async () => {
      try {
        while (runtime.avgQueue.length > 0) {
          const batch = runtime.avgQueue.splice(0, 4);
          await Promise.all(
            batch.map(async (login) => {
              const channel = db().channels[login];
              if (!channel || channel.isDemo || !channel.twitchId) return;
              if (channel.avgSamples > 0 && channel.avgStartFromArchive) return;
              try {
                const avg = await twitch.fetchAverageSeconds(channel.twitchId);
                const current = db().channels[login];
                if (!current) return;
                let touched = false;
                if (avg.samples > 0 && current.avgSamples === 0) {
                  current.avgSeconds = avg.avgSeconds;
                  current.avgSamples = avg.samples;
                  touched = true;
                }
                if (avg.avgStartMinute !== null && !current.avgStartFromArchive) {
                  current.avgStartMinute = avg.avgStartMinute;
                  current.avgStartSamples = avg.startSamples;
                  current.avgStartFromArchive = true;
                  touched = true;
                }
                if (touched) store.save();
              } catch (error) {
                console.warn(`Could not load average stream length for ${login}:`, error.message);
              }
            }),
          );
        }
      } finally {
        runtime.avgWorkerRunning = false;
        if (runtime.avgQueue.length > 0) enqueueAverageEnrichment([]);
      }
    })();
  }

  function enqueueAveragesForUser(user) {
    const logins = user.watchlist
      .map((item) => db().channels[item.login])
      .filter(
        (channel) => channel && !channel.isDemo && channel.twitchId && (channel.avgSamples === 0 || !channel.avgStartFromArchive),
      )
      .map((channel) => channel.login);
    enqueueAverageEnrichment(logins);
  }

  runtime.syncRealChannels = syncRealChannels;
  runtime.enqueueAveragesForUser = enqueueAveragesForUser;

  // ---------- Public metadata ----------
  app.get('/api/meta', (req, res) => {
    const keys = twitch.twitchKeyState();
    res.json({
      mode: mode(),
      twitchConfigured: keys.clientId && keys.clientSecret,
      twitchClientIdRead: keys.clientId,
      twitchClientSecretRead: keys.clientSecret,
      configFileFound: Boolean(runtime.envFile && fs.existsSync(runtime.envFile)),
      demoAvailable: demoAvailable(),
      desktop: Boolean(runtime.desktopOrigin),
      callbackUrl: `${getImportOrigin(req)}${TWITCH_CALLBACK_PATH}`,
      emailResetAvailable: emailConfigured(),
      ...(runtime.envFile ? { configFile: runtime.envFile } : {}),
    });
  });

  // ---------- Auth ----------
  app.post('/api/auth/register', (req, res, next) => {
    try {
      const body = req.body || {};
      const username = String(body.username || '').trim().toLowerCase();
      const displayName = asTrimmed(body.displayName, DISPLAY_NAME_MAX);
      const password = typeof body.password === 'string' ? body.password : '';
      const avatarSeed = clampSeed(body.avatarSeed, 0);

      if (!USERNAME_RE.test(username)) {
        throw httpError(400, 'Usernames need 3 to 20 letters, numbers, or underscores.');
      }
      if (displayName.length < 1 || displayName.length > DISPLAY_NAME_MAX) {
        throw httpError(400, `Display names need 1 to ${DISPLAY_NAME_MAX} characters.`);
      }
      assertPassword(password);
      const email = normalizeEmail(body.email);
      if (email === null) {
        throw httpError(400, 'Enter a valid email address, or leave it empty.');
      }
      if (db().users.some((user) => user.username === username)) {
        throw httpError(409, 'That username is already taken. Try another one.');
      }
      if (email && emailInUse(email)) {
        throw httpError(409, 'That email address is already used by another account.');
      }

      const user = {
        id: crypto.randomUUID(),
        username,
        displayName,
        email: email || null,
        avatarSeed,
        avatarUrl: makeAvatar(displayName, avatarSeed),
        passwordHash: bcrypt.hashSync(password, 10),
        isDemo: false,
        alertMode: 'favorites',
        soundEnabled: true,
        notifyEnabled: true,
        recommendations: { ...DEFAULT_RECOMMENDATION_SETTINGS },
        recapRange: 'rolling',
        theme: DEFAULT_THEME,
        launchAtLogin: false,
        recoveryCodeHash: null,
        watchlist: [],
        hangout: null,
        lurks: [null, null],
        history: [],
        createdAt: new Date().toISOString(),
      };
      db().users.push(user);
      startSession(res, user.id);
      res.status(201).json({ user: publicUser(user) });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/auth/login', (req, res, next) => {
    try {
      const body = req.body || {};
      const username = String(body.username || '').trim().toLowerCase();
      const password = typeof body.password === 'string' ? body.password : '';
      const key = authKey(req, username);

      if (loginLimiter.blocked(key)) {
        throw httpError(429, 'Too many sign-in tries. Wait a few minutes, then try again.');
      }
      const user = db().users.find((candidate) => candidate.username === username);
      if (!user || !user.passwordHash || !bcrypt.compareSync(password, user.passwordHash)) {
        loginLimiter.note(key);
        throw httpError(401, 'That username and password do not match.');
      }
      loginLimiter.clear(key);
      startSession(res, user.id);
      res.json({ user: publicUser(user) });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/auth/recovery', (req, res, next) => {
    try {
      const body = req.body || {};
      const username = String(body.username || '').trim().toLowerCase();
      const code = normalizeRecoveryCode(body.code);
      const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
      const key = authKey(req, username);

      if (loginLimiter.blocked(key)) {
        throw httpError(429, 'Too many sign-in tries. Wait a few minutes, then try again.');
      }
      if (!code) throw httpError(400, 'Enter your recovery code.');
      assertPassword(newPassword);
      const user = db().users.find((candidate) => candidate.username === username);
      const matches = Boolean(user?.recoveryCodeHash) && bcrypt.compareSync(code, user.recoveryCodeHash);
      if (!user || !matches) {
        loginLimiter.note(key);
        throw httpError(401, 'That username and recovery code do not match.');
      }
      loginLimiter.clear(key);
      completePasswordReset(user, newPassword, res);
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/auth/recovery/regenerate', requireAuth, (req, res) => {
    const code = makeRecoveryCode();
    req.user.recoveryCodeHash = bcrypt.hashSync(normalizeRecoveryCode(code), 10);
    store.save();
    res.json({ code, user: publicUser(req.user) });
  });

  // Email password reset: request a single-use link, then set a new password with it.
  app.post('/api/auth/password-reset/request', async (req, res, next) => {
    try {
      const body = req.body || {};
      const identifier = typeof body.identifier === 'string' ? body.identifier.trim() : '';
      const key = req.ip || 'unknown';
      if (resetLimiter.blocked(key)) {
        throw httpError(429, 'Too many reset requests. Wait a few minutes, then try again.');
      }
      if (!emailConfigured()) {
        throw httpError(503, 'Email password reset is not set up on this server. Use a recovery code instead.');
      }
      const origin = resetLinkOrigin(req);
      if (!origin) {
        throw httpError(503, 'Set PUBLIC_URL on this server before sending password reset emails.');
      }
      if (!identifier) throw httpError(400, 'Enter your username or email address.');
      resetLimiter.note(key);
      const message =
        'If that account has an email address, a reset link is on its way. Check your inbox and spam folder.';
      const user = findUserByIdentifier(identifier);
      if (user && user.email) {
        const token = crypto.randomBytes(32).toString('hex');
        try {
          await sendPasswordResetEmail({
            to: user.email,
            displayName: user.displayName,
            resetUrl: `${origin}/?reset=${token}`,
            expiresMinutes: Math.round(PASSWORD_RESET_TTL_MS / 60_000),
          });
        } catch (emailError) {
          console.error('Password reset email failed:', emailError.message);
          throw httpError(502, 'We could not send the reset email right now. Try again later.');
        }
        // Replace earlier links only after the new email is out.
        clearPasswordResets(user.id);
        db().passwordResets[sha256(token)] = { userId: user.id, expiresAt: Date.now() + PASSWORD_RESET_TTL_MS };
        store.save();
      }
      res.json({ message });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/auth/password-reset/confirm', (req, res, next) => {
    try {
      const body = req.body || {};
      const token = typeof body.token === 'string' ? body.token.trim() : '';
      const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
      const key = authKey(req, 'password-reset');
      if (loginLimiter.blocked(key)) {
        throw httpError(429, 'Too many tries. Wait a few minutes, then try again.');
      }
      assertPassword(newPassword);
      const invalidLink = 'That reset link is invalid or has expired. Request a new one.';
      if (!token) throw httpError(400, invalidLink);
      const resets = db().passwordResets;
      const hash = sha256(token);
      const reset = resets[hash];
      const user = reset ? db().users.find((candidate) => candidate.id === reset.userId && !candidate.isDemo) : null;
      if (!reset || reset.expiresAt < Date.now() || !user) {
        if (reset) {
          delete resets[hash];
          store.save();
        }
        loginLimiter.note(key);
        throw httpError(400, invalidLink);
      }
      loginLimiter.clear(key);
      completePasswordReset(user, newPassword, res);
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/auth/demo', (req, res, next) => {
    try {
      if (!demoAvailable()) throw httpError(404, 'Demo mode is not available.');
      const user = db().users.find((candidate) => candidate.isDemo && candidate.id === 'demo-mia');
      if (!user) throw httpError(404, 'Demo mode is not available.');
      startSession(res, user.id);
      res.json({ user: publicUser(user) });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/auth/logout', (req, res) => {
    const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    if (token) {
      const hash = sha256(token);
      const session = db().sessions[hash];
      if (session) {
        undoSnapshots.delete(session.userId);
        delete db().sessions[hash];
        store.save();
      }
    }
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    res.json({ ok: true });
  });

  app.get('/api/auth/me', requireAuth, (req, res) => {
    res.json({ user: publicUser(req.user) });
  });

  app.patch('/api/me', requireAuth, (req, res, next) => {
    try {
      const body = req.body || {};
      const user = req.user;
      const updates = {};
      let emailChanged = false;

      if ('displayName' in body) {
        const displayName = asTrimmed(body.displayName, DISPLAY_NAME_MAX);
        if (displayName.length < 1 || displayName.length > DISPLAY_NAME_MAX) {
          throw httpError(400, `Display names need 1 to ${DISPLAY_NAME_MAX} characters.`);
        }
        updates.displayName = displayName;
      }
      if ('avatarSeed' in body) {
        updates.avatarSeed = clampSeed(body.avatarSeed, user.avatarSeed ?? 0);
      }
      if ('email' in body) {
        const email = normalizeEmail(body.email);
        if (email === null) throw httpError(400, 'Enter a valid email address, or leave it empty.');
        if (email && emailInUse(email, user.id)) {
          throw httpError(409, 'That email address is already used by another account.');
        }
        if ((user.email || '') !== email) {
          updates.email = email || null;
          emailChanged = true;
        }
      }
      if ('displayName' in body || 'avatarSeed' in body) {
        updates.avatarUrl = makeAvatar(
          updates.displayName ?? user.displayName,
          updates.avatarSeed ?? user.avatarSeed ?? 0,
        );
      }
      if ('alertMode' in body) {
        if (!['off', 'favorites', 'all'].includes(body.alertMode)) {
          throw httpError(400, 'Alert mode must be off, favorites, or all.');
        }
        updates.alertMode = body.alertMode;
      }
      if ('soundEnabled' in body) {
        if (typeof body.soundEnabled !== 'boolean') throw httpError(400, 'soundEnabled must be true or false.');
        updates.soundEnabled = body.soundEnabled;
      }
      if ('notifyEnabled' in body) {
        if (typeof body.notifyEnabled !== 'boolean') throw httpError(400, 'notifyEnabled must be true or false.');
        updates.notifyEnabled = body.notifyEnabled;
      }
      if ('recommendations' in body) {
        const validated = validateRecommendationSettingsPatch(body.recommendations, user.recommendations);
        if (validated.error) throw httpError(400, validated.error);
        updates.recommendations = validated.settings;
      }
      if ('recapRange' in body) {
        if (!RECAP_RANGES.includes(body.recapRange)) throw httpError(400, 'Recap range must be rolling or calendar.');
        updates.recapRange = body.recapRange;
      }
      if ('theme' in body) {
        if (!THEME_IDS.includes(body.theme)) {
          throw httpError(400, `Theme must be ${THEME_IDS.slice(0, -1).join(', ')}, or ${THEME_IDS.at(-1)}.`);
        }
        updates.theme = body.theme;
      }
      if ('launchAtLogin' in body) {
        if (typeof body.launchAtLogin !== 'boolean') throw httpError(400, 'launchAtLogin must be true or false.');
        updates.launchAtLogin = body.launchAtLogin;
      }
      Object.assign(user, updates);
      // Links sent to the old address must stop working after a successful email change.
      if (emailChanged) clearPasswordResets(user.id);
      store.save();
      res.json({ user: publicUser(user) });
    } catch (error) {
      next(error);
    }
  });

  // ---------- History / live events / updates ----------
  app.get('/api/history', requireAuth, (req, res) => {
    const nowMs = Date.now();
    res.json({
      wrap: weeklyWrap(req.user.history, nowMs, { range: normalizeRecapRange(req.user.recapRange) }),
      events: historyLog(req.user.history, { now: nowMs, limit: HISTORY_LIMIT }),
      retentionDays: HISTORY_RETENTION_DAYS,
    });
  });

  app.get('/api/events', requireAuth, (req, res) => {
    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    res.write('retry: 5000\n\n');
    const timer = setInterval(() => {
      try {
        res.write(': keepalive\n\n');
      } catch {
        // Client went away.
      }
    }, 25_000);
    timer.unref?.();
    const client = { res, timer };
    runtime.sseClients.add(client);
    const cleanup = () => {
      clearInterval(timer);
      runtime.sseClients.delete(client);
    };
    req.on('close', cleanup);
    res.on('error', cleanup);
  });

  app.get('/api/update', async (req, res, next) => {
    try {
      const now = Date.now();
      if (!runtime.updateCache || now - runtime.updateCache.at > UPDATE_CACHE_MS) {
        runtime.updateCache = {
          at: now,
          data: await checkForUpdate({ currentVersion: runtime.version, feedUrl: runtime.updateFeedUrl }),
        };
      }
      res.json({ ...runtime.updateCache.data, currentVersion: runtime.version });
    } catch (error) {
      next(error);
    }
  });

  // ---------- Watchlist ----------
  app.get('/api/watchlist', requireAuth, async (req, res, next) => {
    try {
      if (twitch.twitchConfigured()) {
        try {
          await syncRealChannels();
        } catch (error) {
          console.warn('Live refresh failed:', error.message);
        }
        enqueueAveragesForUser(req.user);
      }
      res.json(payloadWithUndo(req.user));
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/watchlist', requireAuth, async (req, res, next) => {
    try {
      const raw = req.body?.channel;
      const login = parseChannelInput(raw);
      if (!login) {
        throw httpError(400, 'Enter a Twitch channel name or link, like lunarae or https://twitch.tv/lunarae.');
      }
      const user = req.user;
      if (findItem(user, login)) {
        throw httpError(409, `${login} is already on your watchlist.`);
      }

      let channel = db().channels[login];
      if (twitch.twitchConfigured()) {
        let twitchUser;
        try {
          twitchUser = await twitch.fetchUserByLogin(login);
        } catch (error) {
          console.warn('Twitch lookup failed:', error.message);
          throw httpError(502, 'Could not reach Twitch. Check your connection and try again.');
        }
        if (!twitchUser) {
          throw httpError(404, `No Twitch channel called “${login}” was found.`);
        }
        const [streamResult, avgResult] = await Promise.allSettled([
          twitch.fetchLiveStreams([login]),
          twitch.fetchAverageSeconds(twitchUser.id),
        ]);
        channel = upsertTwitchChannel(login, {
          twitchId: twitchUser.id,
          displayName: twitchUser.display_name,
          avatarUrl: twitchUser.profile_image_url,
          liveStream: streamResult.status === 'fulfilled' ? streamResult.value.get(login) || null : undefined,
          syncedAt: new Date().toISOString(),
        });
        if (avgResult.status === 'fulfilled') {
          const avg = avgResult.value;
          if (avg.samples > 0 && channel.avgSamples === 0) {
            channel.avgSeconds = avg.avgSeconds;
            channel.avgSamples = avg.samples;
          }
          if (avg.avgStartMinute !== null && !channel.avgStartFromArchive) {
            channel.avgStartMinute = avg.avgStartMinute;
            channel.avgStartSamples = avg.startSamples;
            channel.avgStartFromArchive = true;
          }
        }
      } else if (!channel) {
        channel = newChannel(login, {
          displayName: displayNameForInput(raw, login),
          avatarSeed: login.length,
        });
        db().channels[login] = channel;
      }

      const item = {
        login,
        favorite: false,
        addedAt: new Date().toISOString(),
        lastVisitedAt: null,
        lastLurkedAt: null,
      };
      rememberUndo(user, `Added ${watchItemLabel(item, channel)}`);
      user.watchlist.push(item);
      store.save();
      refreshLiveSubscriptions();
      res.status(201).json({ streamer: serializeStreamer(channel, item), ...payloadWithUndo(user) });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/watchlist/import', requireAuth, async (req, res, next) => {
    try {
      const raw = typeof req.body?.text === 'string' ? req.body.text : '';
      if (raw.length > 30_000) throw httpError(400, 'That pasted list is too long.');
      const tokens = raw.split(/[\s,;]+/).filter(Boolean);
      const parsed = [];
      const seen = new Set();
      for (const token of tokens) {
        const login = parseChannelInput(token);
        if (!login || seen.has(login)) continue;
        seen.add(login);
        parsed.push({ login, raw: token });
      }
      if (parsed.length === 0) {
        throw httpError(400, 'No channel names found. Paste names or Twitch links, one per line or separated by commas.');
      }
      if (parsed.length > MAX_TEXT_IMPORT) {
        throw httpError(400, `Paste ${MAX_TEXT_IMPORT} channels or fewer at a time.`);
      }

      const user = req.user;
      const added = [];
      const skipped = [];
      const nowIso = new Date().toISOString();
      const real = twitch.twitchConfigured();
      const importUndo = trackImportUndo(user);

      if (real) {
        const candidates = parsed.filter(({ login }) => {
          if (findItem(user, login)) {
            skipped.push(login);
            return false;
          }
          return true;
        });
        let userMap = new Map();
        let liveMap = new Map();
        if (candidates.length > 0) {
          try {
            userMap = await twitch.fetchUsersByLogins(candidates.map(({ login }) => login));
            const foundLogins = candidates
              .map(({ login }) => login)
              .filter((login) => userMap.has(login));
            if (foundLogins.length > 0) liveMap = await twitch.fetchLiveStreams(foundLogins);
          } catch (error) {
            console.warn('Twitch batch import failed:', error.message);
            throw httpError(502, 'Could not reach Twitch. Check your connection and try again.');
          }
        }
        for (const { login } of candidates) {
          const twitchUser = userMap.get(login);
          if (!twitchUser) {
            skipped.push(login);
            continue;
          }
          importUndo.markAdded();
          upsertTwitchChannel(login, {
            twitchId: twitchUser.id,
            displayName: twitchUser.display_name,
            avatarUrl: twitchUser.profile_image_url,
            liveStream: liveMap.get(login) || null,
            syncedAt: nowIso,
          });
          user.watchlist.push({ login, favorite: false, addedAt: nowIso, lastVisitedAt: null, lastLurkedAt: null });
          added.push(login);
        }
      } else {
        for (const { login, raw: token } of parsed) {
          if (findItem(user, login)) {
            skipped.push(login);
            continue;
          }
          importUndo.markAdded();
          if (!db().channels[login]) {
            db().channels[login] = newChannel(login, {
              displayName: displayNameForInput(token, login),
              avatarSeed: login.length,
            });
          }
          user.watchlist.push({ login, favorite: false, addedAt: nowIso, lastVisitedAt: null, lastLurkedAt: null });
          added.push(login);
        }
      }

      importUndo.finish(added.length);
      store.save();
      enqueueAverageEnrichment(added);
      refreshLiveSubscriptions();
      res.json({ added, skipped, ...payloadWithUndo(user) });
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/watchlist/export', requireAuth, (req, res) => {
    const user = req.user;
    const itemsByLogin = new Map(user.watchlist.map((item) => [item.login, item]));
    const streamers = serializeStreamers(db().channels, user.watchlist).map((streamer) => ({
      login: streamer.login,
      displayName: streamer.displayName,
      nickname: streamer.nickname,
      favorite: streamer.favorite,
      addedAt: streamer.addedAt,
      lastVisitedAt: streamer.lastVisitedAt,
      streamStreak: normalizeStreamStreak(itemsByLogin.get(streamer.login)?.streamStreak),
    }));
    const day = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Disposition', `attachment; filename="hanging-out-watchlist-${day}.json"`);
    res.json({
      app: 'hanging-out',
      version: 1,
      exportedAt: new Date().toISOString(),
      account: user.username,
      streamers,
    });
  });

  app.post('/api/watchlist/restore', requireAuth, async (req, res, next) => {
    try {
      const raw = Array.isArray(req.body?.streamers) ? req.body.streamers : null;
      if (!raw || raw.length === 0) throw httpError(400, 'That file has no saved streamers.');
      if (raw.length > MAX_TEXT_IMPORT) throw httpError(400, `Restore ${MAX_TEXT_IMPORT} channels or fewer at a time.`);
      const entries = [];
      const seen = new Set();
      for (const item of raw) {
        const login = parseChannelInput(typeof item === 'string' ? item : item?.login);
        if (!login || seen.has(login)) continue;
        seen.add(login);
        const rawNickname = item && typeof item === 'object' ? item.nickname : undefined;
        const rawStreak = item && typeof item === 'object' ? item.streamStreak : undefined;
        // Older backups have no streamStreak field, so keep the streak already on the watchlist.
        // Ignore streak objects with no valid count so a broken backup cannot erase a streak.
        const hasStreak = Boolean(
          rawStreak &&
            typeof rawStreak === 'object' &&
            (Number.isInteger(rawStreak.current) || Number.isInteger(rawStreak.best)),
        );
        entries.push({
          login,
          favorite: Boolean(item && typeof item === 'object' && item.favorite),
          displayName: asTrimmed(typeof item === 'object' && item ? item.displayName : '', DISPLAY_NAME_MAX).slice(0, DISPLAY_NAME_MAX),
          hasNickname: typeof rawNickname === 'string' || rawNickname === null,
          nickname: typeof rawNickname === 'string' ? normalizeNickname(rawNickname).slice(0, NICKNAME_MAX) : '',
          hasStreak,
          streamStreak: normalizeStreamStreak(rawStreak),
        });
      }
      if (entries.length === 0) throw httpError(400, 'No channel names found in that backup file.');

      const user = req.user;
      const added = [];
      const updated = [];
      let skipped = 0;
      const nowIso = new Date().toISOString();
      const restoreUndo = trackImportUndo(user, 'Restored');
      const real = twitch.twitchConfigured();
      let userMap = new Map();
      let liveMap = new Map();
      const candidates = entries.filter((entry) => !findItem(user, entry.login));
      if (real && candidates.length > 0) {
        try {
          userMap = await twitch.fetchUsersByLogins(candidates.map((entry) => entry.login));
          const found = candidates.map((entry) => entry.login).filter((login) => userMap.has(login));
          if (found.length > 0) liveMap = await twitch.fetchLiveStreams(found);
        } catch (error) {
          console.warn('Twitch backup restore failed:', error.message);
          throw httpError(502, 'Could not reach Twitch. Check your connection and try again.');
        }
      }
      for (const entry of entries) {
        const existing = findItem(user, entry.login);
        if (existing) {
          const favoriteChanged = existing.favorite !== entry.favorite;
          const currentNickname = typeof existing.nickname === 'string' ? existing.nickname : '';
          const nicknameChanged = entry.hasNickname && entry.nickname !== currentNickname;
          const currentStreak = normalizeStreamStreak(existing.streamStreak);
          const streakChanged =
            entry.hasStreak &&
            (entry.streamStreak.current !== currentStreak.current ||
              entry.streamStreak.best !== currentStreak.best ||
              entry.streamStreak.lastStreamAt !== currentStreak.lastStreamAt);
          if (favoriteChanged || nicknameChanged || streakChanged) {
            // Snapshot before changing anything, so one Undo restores the old list.
            restoreUndo.markAdded();
            if (favoriteChanged) existing.favorite = entry.favorite;
            if (nicknameChanged) {
              if (entry.nickname) existing.nickname = entry.nickname;
              else delete existing.nickname;
            }
            if (streakChanged) existing.streamStreak = entry.streamStreak;
            updated.push(entry.login);
          } else {
            skipped += 1;
          }
          continue;
        }
        if (real) {
          const twitchUser = userMap.get(entry.login);
          if (!twitchUser) {
            skipped += 1;
            continue;
          }
          restoreUndo.markAdded();
          upsertTwitchChannel(entry.login, {
            twitchId: twitchUser.id,
            displayName: twitchUser.display_name,
            avatarUrl: twitchUser.profile_image_url,
            liveStream: liveMap.get(entry.login) || null,
            syncedAt: nowIso,
          });
        } else {
          restoreUndo.markAdded();
          if (!db().channels[entry.login]) {
            db().channels[entry.login] = newChannel(entry.login, {
              displayName: entry.displayName || entry.login,
              avatarSeed: entry.login.length,
            });
          }
        }
        const newItem = {
          login: entry.login,
          favorite: entry.favorite,
          addedAt: nowIso,
          lastVisitedAt: null,
          lastLurkedAt: null,
        };
        if (entry.nickname) newItem.nickname = entry.nickname;
        if (entry.hasStreak) newItem.streamStreak = entry.streamStreak;
        user.watchlist.push(newItem);
        added.push(entry.login);
      }
      restoreUndo.finish(added.length + updated.length);
      store.save();
      enqueueAverageEnrichment(added);
      refreshLiveSubscriptions();
      res.json({ added, updated, skipped, ...payloadWithUndo(user) });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/watchlist/:login/watch', requireAuth, (req, res, next) => {
    try {
      const login = String(req.params.login || '').toLowerCase();
      const user = req.user;
      const item = findItem(user, login);
      const channel = db().channels[login];
      if (!item || !channel) throw httpError(404, 'That streamer is not on your watchlist.');
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const rawReplaceSlot = req.body?.replaceSlot;
      let replaceSlot = null;
      if (rawReplaceSlot !== undefined && rawReplaceSlot !== null) {
        if (rawReplaceSlot !== 1 && rawReplaceSlot !== 2) throw httpError(400, 'Lurk slot must be 1 or 2.');
        replaceSlot = rawReplaceSlot;
      }

      const startsHangout = !user.hangout || user.hangout.login !== login;
      let nextLurks = activeLurks(user);
      if (startsHangout) {
        const plan = lurkSlotsForHangout(nextLurks, login, replaceSlot);
        if (plan.error === 'empty-slot') throw httpError(409, `Lurk ${replaceSlot} is already empty.`);
        if (plan.error === 'replace-required') {
          throw httpError(409, 'Two lurks are active. Choose which lurk to replace when you start a hangout.');
        }
        nextLurks = plan.lurks;
      }
      rememberUndo(user, `Watched ${watchItemLabel(item, channel)}`);
      item.lastVisitedAt = nowIso;
      if (startsHangout) {
        user.lurks = nextLurks;
        user.hangout = { login, startedAt: nowIso };
        noteHistory(user, 'hangout', login, nowMs);
      }
      noteHistory(user, 'visit', login, nowMs);
      countLiveStream(item, channel, nowIso);
      store.save();
      res.json({
        ...streamerActionResponse(user, channel, item, nowMs),
        hangout: user.hangout,
        lurks: activeLurks(user),
        statement: `currently hanging out at https://twitch.tv/${login}`,
      });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/watchlist/:login/visit', requireAuth, (req, res, next) => {
    try {
      const login = String(req.params.login || '').toLowerCase();
      const user = req.user;
      const item = findItem(user, login);
      const channel = db().channels[login];
      if (!item || !channel) throw httpError(404, 'That streamer is not on your watchlist.');
      const nowMs = Date.now();
      rememberUndo(user, `Marked ${watchItemLabel(item, channel)} visited`);
      item.lastVisitedAt = new Date(nowMs).toISOString();
      noteHistory(user, 'visit', login, nowMs);
      store.save();
      res.json(streamerActionResponse(user, channel, item, nowMs));
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/watchlist/:login/lurk', requireAuth, (req, res, next) => {
    try {
      const login = String(req.params.login || '').toLowerCase();
      const user = req.user;
      const item = findItem(user, login);
      const channel = db().channels[login];
      if (!item || !channel) throw httpError(404, 'That streamer is not on your watchlist.');
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const current = activeLurks(user);
      const statement = `currently lurking at https://twitch.tv/${login}`;

      if (user.hangout?.login === login) {
        throw httpError(409, 'You are already hanging out with this streamer. End the hangout before you lurk.');
      }

      const existingSlot = current.findIndex((lurk) => lurk?.login === login);
      if (existingSlot >= 0) {
        if (countLiveStream(item, channel, nowIso)) store.save();
        res.json({
          alreadyLurking: true,
          lurkSlot: existingSlot + 1,
          lurks: current,
          ...streamerActionResponse(user, channel, item, nowMs),
          statement,
        });
        return;
      }

      const activeCount = current.filter(Boolean).length;
      if (lurkCapacity(Boolean(user.hangout), activeCount) === 0) {
        throw httpError(
          409,
          user.hangout
            ? 'You can hang out and lurk on only one other stream. End your lurk first.'
            : 'Both lurk slots are full. End one lurk first.',
        );
      }
      const slot = current[0] === null ? 0 : 1;

      rememberUndo(user, `Lurked on ${watchItemLabel(item, channel)}`);
      const next = current.map((lurk) => (lurk ? { ...lurk } : null));
      next[slot] = { login, startedAt: nowIso };
      user.lurks = next;
      item.lastLurkedAt = nowIso;
      countLiveStream(item, channel, nowIso);
      noteHistory(user, 'lurk', login, nowMs);
      store.save();
      res.json({
        alreadyLurking: false,
        lurkSlot: slot + 1,
        lurks: activeLurks(user),
        ...streamerActionResponse(user, channel, item, nowMs),
        statement,
      });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/lurk/:slot/end', requireAuth, (req, res, next) => {
    try {
      const slotNumber = Number(req.params.slot);
      if (slotNumber !== 1 && slotNumber !== 2) throw httpError(400, 'Lurk slot must be 1 or 2.');
      const user = req.user;
      const current = activeLurks(user);
      const entry = current[slotNumber - 1];
      if (!entry) throw httpError(409, `Lurk ${slotNumber} is already empty.`);
      const item = findItem(user, entry.login);
      const channel = db().channels[entry.login];
      rememberUndo(user, `Ended lurk on ${watchItemLabel(item, channel)}`);
      const next = current.map((lurk) => (lurk ? { ...lurk } : null));
      next[slotNumber - 1] = null;
      user.lurks = next;
      store.save();
      res.json({ lurks: activeLurks(user), undo: currentUndo(user.id) });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/watchlist/:login/streak/reset', requireAuth, (req, res, next) => {
    try {
      const login = String(req.params.login || '').toLowerCase();
      const user = req.user;
      const item = findItem(user, login);
      const channel = db().channels[login];
      if (!item || !channel) throw httpError(404, 'That streamer is not on your watchlist.');
      rememberUndo(user, `Reset streak for ${watchItemLabel(item, channel)}`);
      item.streamStreak = resetStreamStreak(item.streamStreak);
      store.save();
      res.json({ streamer: serializeStreamer(channel, item), undo: currentUndo(user.id) });
    } catch (error) {
      next(error);
    }
  });

  app.patch('/api/watchlist/:login/streak', requireAuth, (req, res, next) => {
    try {
      const login = String(req.params.login || '').toLowerCase();
      const user = req.user;
      const item = findItem(user, login);
      const channel = db().channels[login];
      if (!item || !channel) throw httpError(404, 'That streamer is not on your watchlist.');
      const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
      const counts = validateStreakCounts(body.current, body.best);
      if ('error' in counts) throw httpError(400, counts.error);
      const { current, best } = counts;
      const before = normalizeStreamStreak(item.streamStreak);
      if (before.current !== current || before.best !== best) {
        rememberUndo(user, `Edited streak for ${watchItemLabel(item, channel)}`);
        item.streamStreak = editStreamStreak(before, current, best, new Date().toISOString());
        store.save();
      }
      res.json({ streamer: serializeStreamer(channel, item), undo: currentUndo(user.id) });
    } catch (error) {
      next(error);
    }
  });

  app.patch('/api/watchlist/:login', requireAuth, (req, res, next) => {
    try {
      const login = String(req.params.login || '').toLowerCase();
      const user = req.user;
      const item = findItem(user, login);
      const channel = db().channels[login];
      if (!item || !channel) throw httpError(404, 'That streamer is not on your watchlist.');
      const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
      const hasFavorite = Object.prototype.hasOwnProperty.call(body, 'favorite');
      const hasNickname = Object.prototype.hasOwnProperty.call(body, 'nickname');
      if (hasFavorite === hasNickname) throw httpError(400, 'Send either favorite or nickname.');

      if (hasFavorite) {
        if (typeof body.favorite !== 'boolean') throw httpError(400, 'favorite must be true or false.');
        rememberUndo(
          user,
          body.favorite
            ? `Added ${watchItemLabel(item, channel)} to favorites`
            : `Removed ${watchItemLabel(item, channel)} from favorites`,
        );
        item.favorite = body.favorite;
        store.save();
        res.json({ streamer: serializeStreamer(channel, item), undo: currentUndo(user.id) });
        return;
      }

      if (typeof body.nickname !== 'string') throw httpError(400, 'nickname must be a string.');
      const nickname = normalizeNickname(body.nickname);
      if (nickname.length > NICKNAME_MAX) {
        throw httpError(400, `Nicknames need ${NICKNAME_MAX} characters or fewer.`);
      }
      const previousNickname = typeof item.nickname === 'string' ? item.nickname : '';
      if (nickname !== previousNickname) {
        rememberUndo(user, `Changed nickname for ${watchItemLabel(item, channel)}`);
        if (nickname) item.nickname = nickname;
        else delete item.nickname;
        store.save();
      }
      res.json({ streamer: serializeStreamer(channel, item), undo: currentUndo(user.id) });
    } catch (error) {
      next(error);
    }
  });

  app.delete('/api/watchlist/:login', requireAuth, (req, res, next) => {
    try {
      const login = String(req.params.login || '').toLowerCase();
      const user = req.user;
      const index = user.watchlist.findIndex((item) => item.login === login);
      if (index < 0) throw httpError(404, 'That streamer is not on your watchlist.');
      const item = user.watchlist[index];
      const channel = db().channels[login];
      rememberUndo(user, `Removed ${watchItemLabel(item, channel)}`);
      user.watchlist.splice(index, 1);
      if (user.hangout?.login === login) user.hangout = null;
      user.lurks = activeLurks(user);
      store.save();
      refreshLiveSubscriptions();
      res.json({ removed: login, ...payloadWithUndo(user) });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/hangout/end', requireAuth, (req, res, next) => {
    try {
      if (req.user.hangout) rememberUndo(req.user, 'Ended hangout');
      req.user.hangout = null;
      store.save();
      res.json({ hangout: null, undo: currentUndo(req.user.id) });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/undo', requireAuth, (req, res, next) => {
    try {
      const user = req.user;
      const stack = activeUndoStack(user.id);
      if (!stack || stack.length === 0) {
        throw httpError(410, 'There is nothing to undo right now.');
      }
      const snapshot = stack.pop();
      if (stack.length === 0) undoSnapshots.delete(user.id);
      else undoSnapshots.set(user.id, stack);
      user.watchlist = snapshot.watchlist.map((item) => ({ ...item }));
      user.hangout = snapshot.hangout ? { ...snapshot.hangout } : null;
      user.lurks = normalizeLurks(snapshot.lurks);
      user.history = Array.isArray(snapshot.history) ? snapshot.history.map((entry) => ({ ...entry })) : [];
      store.save();
      refreshLiveSubscriptions();
      res.json({ undone: true, undoneLabel: snapshot.label, ...payloadWithUndo(user) });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/sync', requireAuth, async (req, res, next) => {
    try {
      if (twitch.twitchConfigured()) {
        try {
          await syncRealChannels({ force: true });
        } catch (error) {
          console.warn('Live refresh failed:', error.message);
        }
        enqueueAveragesForUser(req.user);
      }
      res.json(payloadWithUndo(req.user));
    } catch (error) {
      next(error);
    }
  });

  // ---------- Demo helpers ----------
  app.post('/api/demo/toggle-live', requireAuth, (req, res, next) => {
    try {
      if (mode() !== 'demo') throw httpError(403, 'Demo live controls are only available in demo mode.');
      const user = req.user;
      const entries = user.watchlist
        .map((item) => ({ item, channel: db().channels[item.login] }))
        .filter(({ channel }) => Boolean(channel));
      if (entries.length === 0) throw httpError(409, 'Add at least one channel before simulating live activity.');

      const offline = entries.filter(({ channel }) => !channel.isLive);
      let toggled = null;
      const nowIso = new Date().toISOString();
      if (offline.length > 0) {
        let pool = offline;
        if (user.alertMode === 'favorites') {
          const favoritesOffline = offline.filter(({ item }) => item.favorite);
          if (favoritesOffline.length > 0) pool = favoritesOffline;
        }
        const pick = pool.find(({ channel }) => !channel.isDemo) || pool[0];
        pick.channel.isLive = true;
        pick.channel.liveStartedAt = nowIso;
        pick.channel.liveTitle = 'Demo stream: come say hi!';
        pick.channel.gameName = 'Just Chatting';
        pick.channel.viewerCount = 120 + Math.floor(Math.random() * 800);
        pick.channel.lastSyncedAt = nowIso;
        toggled = pick.channel;
      } else {
        for (const { channel } of entries) {
          if (channel.isLive) noteStreamEnded(channel.login, channel.liveStartedAt);
          channel.isLive = false;
          channel.liveStartedAt = null;
          channel.liveTitle = null;
          channel.gameName = null;
          channel.viewerCount = 0;
          channel.lastSyncedAt = nowIso;
        }
      }
      store.save();
      runtime.broadcastLiveChanged?.();
      const toggledItem = toggled ? user.watchlist.find((item) => item.login === toggled.login) : null;
      res.json({
        toggled: toggled
          ? { login: toggled.login, displayName: watchItemLabel(toggledItem, toggled), wentLive: true }
          : null,
        ...payloadWithUndo(user),
      });
    } catch (error) {
      next(error);
    }
  });

  // ---------- Twitch following-list import (OAuth) ----------
  app.get('/api/twitch/import/start', (req, res) => {
    if (!twitch.twitchConfigured()) {
      res.status(503).json({
        error: 'Twitch API keys are not configured yet. Add TWITCH_CLIENT_ID and TWITCH_CLIENT_SECRET, then restart the app.',
      });
      return;
    }
    const user = currentUser(req);
    if (!user) {
      res.redirect('/?import=error&message=' + encodeURIComponent('Please sign in before importing.'));
      return;
    }
    const origin = getImportOrigin(req);
    const redirectUri = `${origin}${TWITCH_CALLBACK_PATH}`;
    const state = crypto.randomBytes(24).toString('hex');
    const now = Date.now();
    for (const [key, entry] of Object.entries(db().oauthStates)) {
      if (entry.expiresAt < now) delete db().oauthStates[key];
    }
    db().oauthStates[state] = { userId: user.id, origin, redirectUri, expiresAt: now + 10 * 60 * 1000 };
    store.save();
    res.redirect(twitch.buildAuthorizeUrl({ redirectUri, state }));
  });

  app.get(TWITCH_CALLBACK_PATH, async (req, res) => {
    const state = typeof req.query.state === 'string' ? req.query.state : '';
    const saved = state ? db().oauthStates[state] : null;
    if (!saved || saved.expiresAt < Date.now()) {
      if (state && db().oauthStates[state]) {
        delete db().oauthStates[state];
        store.save();
      }
      // The desktop app returns to its fixed localhost origin. The web app uses a relative redirect
      // so a bad Host header cannot send the browser to another site.
      res.redirect(
        `${runtime.desktopOrigin || ''}/?${new URLSearchParams({
          import: 'error',
          message: 'This Twitch import link expired or was already used. Start the import again.',
        }).toString()}`,
      );
      return;
    }
    delete db().oauthStates[state];
    store.save();

    const redirectToApp = (params) => {
      res.redirect(`${saved.origin}/?${new URLSearchParams(params).toString()}`);
    };

    try {
      if (req.query.error || typeof req.query.code !== 'string') {
        throw new Error('Twitch access was cancelled.');
      }
      const localUser = db().users.find((user) => user.id === saved.userId);
      if (!localUser) throw new Error('Your Hanging Out account no longer exists.');

      const token = await twitch.exchangeCode({ code: req.query.code, redirectUri: saved.redirectUri });
      const accessToken = token.access_token;
      const me = await twitch.helix('/users', { userToken: accessToken });
      const twitchUser = me.data?.[0];
      if (!twitchUser) throw new Error('Could not read your Twitch profile.');

      const follows = await twitch.fetchFollowedChannels({ userId: twitchUser.id, accessToken });
      let followedStreams = null;
      try {
        followedStreams = await twitch.fetchFollowedStreams({ userId: twitchUser.id, accessToken });
      } catch (error) {
        console.warn('Could not load followed live streams:', error.message);
      }
      // If the live lookup failed, liveMap stays null so cached live channels keep their state.
      const liveMap = followedStreams
        ? new Map(followedStreams.map((stream) => [stream.user_login.toLowerCase(), stream]))
        : null;

      const profileMap = await twitch.fetchUsersByLogins(
        follows.map((follow) => String(follow.broadcaster_login || '').toLowerCase()).filter(Boolean),
      );
      const nowIso = new Date().toISOString();
      const added = [];
      let skipped = 0;
      const importUndo = trackImportUndo(localUser);
      for (const follow of follows) {
        const login = String(follow.broadcaster_login || '').toLowerCase();
        if (!login) {
          skipped += 1;
          continue;
        }
        if (findItem(localUser, login)) {
          skipped += 1;
          continue;
        }
        importUndo.markAdded();
        const profile = profileMap.get(login);
        upsertTwitchChannel(login, {
          twitchId: follow.broadcaster_id || profile?.id || null,
          displayName: profile?.display_name || follow.broadcaster_name,
          avatarUrl: profile?.profile_image_url,
          avatarSeed: login.length,
          liveStream: liveMap ? liveMap.get(login) || null : undefined,
          syncedAt: nowIso,
        });
        localUser.watchlist.push({
          login,
          favorite: false,
          addedAt: nowIso,
          lastVisitedAt: null,
          lastLurkedAt: null,
        });
        added.push(login);
      }

      importUndo.finish(added.length);
      localUser.twitchUserId = twitchUser.id;
      localUser.twitchLogin = twitchUser.login;
      store.save();
      enqueueAverageEnrichment(added);
      refreshLiveSubscriptions();
      redirectToApp({ import: 'ok', added: String(added.length), skipped: String(skipped) });
    } catch (error) {
      console.warn('Twitch import failed:', error.message);
      redirectToApp({ import: 'error', message: error.message || 'Twitch import failed.' });
    }
  });

  // Unknown API routes stay inside the API so they never get the SPA's HTML.
  app.use('/api', (req, res) => {
    res.status(404).json({ error: 'API route not found.' });
  });
}

export async function startServer({
  dev = false,
  port = 3000,
  host = '0.0.0.0',
  dataDir = null,
  desktopOrigin = null,
  envFile = null,
} = {}) {
  const resolvedEnvFile = typeof envFile === 'string' && envFile.trim() ? path.resolve(envFile) : null;
  loadDotEnv(resolvedEnvFile);
  const fixedDesktopOrigin = desktopOrigin ? cleanOrigin(desktopOrigin) : null;
  if (desktopOrigin && !fixedDesktopOrigin) {
    throw new Error('desktopOrigin must be a plain http(s) origin, such as http://localhost:43117.');
  }
  if (fixedDesktopOrigin) {
    const desktopUrl = new URL(fixedDesktopOrigin);
    const desktopPort = Number(desktopUrl.port || (desktopUrl.protocol === 'https:' ? 443 : 80));
    if (Number(port) !== desktopPort) {
      throw new Error(`desktopOrigin ${fixedDesktopOrigin} needs port ${desktopPort}, but startServer received port ${port}.`);
    }
    if (desktopUrl.hostname === 'localhost' && (host !== 'localhost' || dev)) {
      throw new Error(
        `desktopOrigin ${fixedDesktopOrigin} needs host "localhost" and dev: false so both IPv4 and IPv6 loopback addresses are served.`,
      );
    }
  }
  const dbDir = dataDir || process.env.DATA_DIR || path.join(ROOT_DIR, 'data');
  fs.mkdirSync(dbDir, { recursive: true });
  const store = new Store(path.join(dbDir, 'app.json'), () => (twitch.twitchConfigured() ? emptyDb() : createDemoDb()));
  let packageVersion = '0.0.0';
  try {
    packageVersion = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8')).version || packageVersion;
  } catch {
    // Keep the fallback version if package.json cannot be read.
  }
  const runtime = {
    desktopOrigin: fixedDesktopOrigin,
    envFile: resolvedEnvFile,
    syncRealChannels: null,
    enqueueAveragesForUser: null,
    syncPromise: null,
    lastTwitchSyncAt: 0,
    twitchSyncError: null,
    avgAttempted: new Set(),
    avgQueue: [],
    avgWorkerRunning: false,
    sseClients: new Set(),
    broadcastLiveChanged: null,
    refreshEventSub: null,
    updateCache: null,
    updateFeedUrl: resolveUpdateFeedUrl({
      envUrl: process.env.UPDATE_FEED_URL,
      bakedUrl: readBakedUpdateFeed(path.join(ROOT_DIR, 'shared', 'update-default.json')),
    }),
    version: packageVersion,
  };

  runtime.broadcastLiveChanged = () => {
    for (const client of runtime.sseClients) {
      try {
        client.res.write('event: sync\ndata: {"kind":"live"}\n\n');
      } catch {
        // Client went away; cleanup runs on close.
      }
    }
  };

  const app = express();
  app.disable('x-powered-by');
  // The desktop server only listens on loopback and ignores web proxy settings.
  const proxyHops = fixedDesktopOrigin ? 0 : trustProxyHops();
  if (proxyHops > 0) app.set('trust proxy', proxyHops);
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    if (req.path.startsWith('/api')) res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.use(express.json({ limit: '256kb' }));

  buildApi(app, store, runtime);

  const httpServer = http.createServer(app);
  let vite = null;

  if (dev) {
    const { createServer: createViteServer } = await import('vite');
    const extraHosts = (process.env.__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS || '')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean);
    vite = await createViteServer({
      root: ROOT_DIR,
      appType: 'spa',
      server: {
        middlewareMode: true,
        hmr: { server: httpServer },
        allowedHosts: extraHosts.length > 0 ? extraHosts : undefined,
      },
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(ROOT_DIR, 'dist');
    const indexFile = path.join(distDir, 'index.html');
    if (!fs.existsSync(indexFile)) {
      throw new Error('The frontend build is missing. Run "npm run build" first.');
    }
    app.use(express.static(distDir, { index: false, maxAge: '1h' }));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api')) return next();
      res.sendFile(indexFile);
    });
  }

  // Central error handler. API errors are JSON; everything else is passed on.
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    const status = Number.isInteger(error.status) ? error.status : 500;
    if (status >= 500) console.error('Server error:', error);
    if (req.path.startsWith('/api')) {
      const message =
        status >= 500 && !error.status ? 'Something went wrong on our side. Please try again.' : error.message;
      res.status(status).json({ error: message });
      return;
    }
    next(error);
  });

  const servers = [httpServer];

  function listen(server, listenPort, listenHost) {
    return new Promise((resolve, reject) => {
      const onError = (error) => {
        server.off('listening', onListening);
        reject(error);
      };
      const onListening = () => {
        server.off('error', onError);
        resolve();
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(listenPort, listenHost);
    });
  }

  function closeHttpServer(server) {
    return new Promise((resolve) => {
      if (!server.listening) {
        resolve();
        return;
      }
      server.close(() => resolve());
    });
  }

  if (host === 'localhost' && !dev) {
    // "localhost" can resolve to IPv4 or IPv6. Listen on both loopback addresses on the same port
    // so browser redirects and callbacks always reach the desktop app. Nothing is exposed to the LAN.
    await listen(httpServer, port, '127.0.0.1');
    const boundPort = httpServer.address().port;
    const ipv6Server = http.createServer(app);
    try {
      await listen(ipv6Server, boundPort, '::1');
      servers.push(ipv6Server);
    } catch (error) {
      if (error.code !== 'EAFNOSUPPORT' && error.code !== 'EADDRNOTAVAIL') {
        await closeHttpServer(httpServer);
        throw error;
      }
      // IPv6 loopback is unavailable on this machine. IPv4 loopback is enough.
    }
  } else {
    await listen(httpServer, port, host);
  }

  const address = httpServer.address();
  const actualPort = address && typeof address === 'object' ? address.port : port;
  const url = fixedDesktopOrigin || `http://127.0.0.1:${actualPort}`;

  // EventSub WebSocket gives live alerts as soon as a channel goes live or offline.
  // Tests and older runtimes can turn it off; polling still works without it.
  let eventSub = null;
  if (
    twitch.twitchConfigured() &&
    process.env.HANGING_OUT_DISABLE_EVENTSUB !== '1' &&
    typeof globalThis.WebSocket === 'function'
  ) {
    const getBroadcasterIds = () => {
      const ids = new Set();
      for (const user of store.data.users) {
        for (const item of user.watchlist) {
          const channel = store.data.channels[item.login];
          if (channel && !channel.isDemo && channel.twitchId) ids.add(String(channel.twitchId));
        }
      }
      return [...ids];
    };
    eventSub = createEventSubClient({
      getBroadcasterIds,
      subscribe: (sessionId, broadcasterId) => twitch.subscribeStreamEvents(sessionId, broadcasterId),
      onLiveChange: () => runtime.broadcastLiveChanged?.(),
    });
    runtime.refreshEventSub = () => eventSub?.refresh();
    eventSub.start();
  }

  const backgroundTimer = setInterval(() => {
    if (!twitch.twitchConfigured() || !runtime.syncRealChannels) return;
    runtime
      .syncRealChannels({ force: true })
      .then(() => {
        for (const user of store.data.users) runtime.enqueueAveragesForUser?.(user);
      })
      .catch((error) => console.warn('Background live refresh failed:', error.message));
  }, 60_000);
  backgroundTimer.unref?.();

  let closed = false;
  async function close() {
    if (closed) return;
    closed = true;
    clearInterval(backgroundTimer);
    eventSub?.stop();
    for (const client of runtime.sseClients) {
      clearInterval(client.timer);
      try {
        client.res.end();
      } catch {
        // Already closed.
      }
    }
    runtime.sseClients.clear();
    for (const server of servers) server.closeAllConnections?.();
    if (vite) {
      try {
        await vite.close();
      } catch {
        // The process is already shutting down.
      }
    }
    await Promise.all(servers.map((server) => closeHttpServer(server)));
  }

  return { app, httpServer, store, url, port: actualPort, close };
}
