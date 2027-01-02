import fs from 'node:fs';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { makeAvatar } from '../shared/avatars.mjs';
import { appendHistory } from '../shared/recap.mjs';
import { DEFAULT_THEME } from '../shared/themes.mjs';

export function emptyDb() {
  return {
    version: 1,
    seededAt: null,
    users: [],
    sessions: {},
    passwordResets: {},
    oauthStates: {},
    channels: {},
  };
}

/** Give pre-recap accounts a starting history from their saved visits and active hangout. */
export function backfillHistory(user, now = Date.now()) {
  if (!user || typeof user !== 'object' || Array.isArray(user.history)) return;
  const events = [];
  for (const item of Array.isArray(user.watchlist) ? user.watchlist : []) {
    if (!item || typeof item.login !== 'string' || !item.login) continue;
    if (typeof item.lastVisitedAt !== 'string' || !Number.isFinite(Date.parse(item.lastVisitedAt))) continue;
    events.push({ type: 'visit', login: item.login, at: item.lastVisitedAt });
  }
  const hangoutLogin = user.hangout?.login;
  const hangoutStartedAt = user.hangout?.startedAt;
  if (
    typeof hangoutLogin === 'string' &&
    hangoutLogin &&
    typeof hangoutStartedAt === 'string' &&
    Number.isFinite(Date.parse(hangoutStartedAt))
  ) {
    events.push({ type: 'hangout', login: hangoutLogin, at: hangoutStartedAt });
  }
  events.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  let history = [];
  for (const event of events) history = appendHistory(history, event, now);
  user.history = history;
}

export class Store {
  constructor(filePath, createInitial) {
    this.file = filePath;
    this.data = this.#load(createInitial);
  }

  #load(createInitial) {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    if (!fs.existsSync(this.file)) {
      const fresh = createInitial();
      this.#write(fresh);
      return fresh;
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      const base = emptyDb();
      const users = Array.isArray(parsed.users) ? parsed.users : [];
      for (const user of users) backfillHistory(user);
      return {
        ...base,
        ...parsed,
        users,
        sessions: parsed.sessions || {},
        passwordResets: parsed.passwordResets || {},
        oauthStates: parsed.oauthStates || {},
        channels: parsed.channels || {},
      };
    } catch (error) {
      const backup = `${this.file}.corrupt-${Date.now()}`;
      try {
        fs.copyFileSync(this.file, backup);
      } catch {
        // The backup is best-effort. A fresh database still lets the app start.
      }
      const fresh = createInitial();
      this.#write(fresh);
      return fresh;
    }
  }

  #write(data) {
    const temp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(temp, this.file);
  }

  save() {
    this.#write(this.data);
  }
}

const DEMO_CHANNELS = [
  {
    login: 'lunarae',
    displayName: 'Luna Rae',
    isLive: true,
    liveMinutes: 134,
    liveTitle: 'Cozy cabin build + chatting',
    gameName: 'Minecraft',
    viewerCount: 1842,
    avgMinutes: 252,
    startMinute: 1140,
  },
  {
    login: 'pixelpilot',
    displayName: 'Pixel Pilot',
    isLive: true,
    liveMinutes: 47,
    liveTitle: 'Ranked climbs, no stress',
    gameName: 'Valorant',
    viewerCount: 964,
    avgMinutes: 185,
    startMinute: 900,
  },
  {
    login: 'mossy_mic',
    displayName: 'Mossy Mic',
    isLive: true,
    liveMinutes: 270,
    liveTitle: 'Rainy day farming and lo-fi',
    gameName: 'Stardew Valley',
    viewerCount: 2310,
    avgMinutes: 285,
    startMinute: 1020,
  },
  {
    login: 'kettlenerd',
    displayName: 'Kettle Nerd',
    isLive: true,
    liveMinutes: 152,
    liveTitle: 'Tea, puzzles, and good vibes',
    gameName: 'Just Chatting',
    viewerCount: 487,
    avgMinutes: 170,
    startMinute: 990,
  },
  {
    login: 'novacraft',
    displayName: 'Nova Craft',
    isLive: true,
    liveMinutes: 240,
    liveTitle: 'First look at the new update',
    gameName: 'Sea of Thieves',
    viewerCount: 1226,
    avgMinutes: 300,
    startMinute: 1200,
  },
  {
    login: 'sproutshy',
    displayName: 'Sprout Shy',
    isLive: false,
    liveMinutes: 0,
    liveTitle: null,
    gameName: null,
    viewerCount: 0,
    avgMinutes: 200,
    startMinute: 1080,
  },
  {
    login: 'bytebaker',
    displayName: 'Byte Baker',
    isLive: false,
    liveMinutes: 0,
    liveTitle: null,
    gameName: null,
    viewerCount: 0,
    avgMinutes: 155,
    startMinute: 780,
  },
  {
    login: 'cloudcuddler',
    displayName: 'Cloud Cuddler',
    isLive: false,
    liveMinutes: 0,
    liveTitle: null,
    gameName: null,
    viewerCount: 0,
    avgMinutes: 370,
    startMinute: 1260,
  },
  {
    login: 'orbitollie',
    displayName: 'Orbit Ollie',
    isLive: false,
    liveMinutes: 0,
    liveTitle: null,
    gameName: null,
    viewerCount: 0,
    avgMinutes: 242,
    startMinute: 840,
  },
  {
    login: 'tavern_tales',
    displayName: 'Tavern Tales',
    isLive: false,
    liveMinutes: 0,
    liveTitle: null,
    gameName: null,
    viewerCount: 0,
    avgMinutes: 210,
    startMinute: 1170,
  },
  {
    login: 'velvetvolt',
    displayName: 'Velvet Volt',
    isLive: false,
    liveMinutes: 0,
    liveTitle: null,
    gameName: null,
    viewerCount: 0,
    avgMinutes: 135,
    startMinute: 720,
  },
  {
    login: 'whimsycoder',
    displayName: 'Whimsy Coder',
    isLive: false,
    liveMinutes: 0,
    liveTitle: null,
    gameName: null,
    viewerCount: 0,
    avgMinutes: 290,
    startMinute: 1320,
  },
];

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

const DEMO_MIA = [
  { login: 'lunarae', favorite: true, visitedAgo: 2 * DAY, lurkedAgo: 1 * DAY, streamStreak: { current: 2, best: 2 } },
  { login: 'mossy_mic', favorite: true, visitedAgo: 12 * DAY, lurkedAgo: 2 * HOUR },
  { login: 'pixelpilot', favorite: false, visitedAgo: 6 * HOUR, lurkedAgo: 9 * DAY, streamStreak: { current: 3, best: 5 } },
  { login: 'kettlenerd', favorite: false, visitedAgo: null, lurkedAgo: null, streamStreak: { current: 2, best: 4 } },
  { login: 'novacraft', favorite: false, visitedAgo: 8 * DAY, lurkedAgo: 10 * DAY },
  { login: 'sproutshy', favorite: false, visitedAgo: 1 * DAY, lurkedAgo: 8 * DAY },
  { login: 'bytebaker', favorite: false, visitedAgo: 20 * DAY, lurkedAgo: 25 * DAY },
  { login: 'cloudcuddler', favorite: false, visitedAgo: null, lurkedAgo: null },
  { login: 'orbitollie', favorite: true, visitedAgo: 5 * DAY, lurkedAgo: 9 * DAY },
  { login: 'tavern_tales', favorite: false, visitedAgo: 32 * DAY, lurkedAgo: 40 * DAY },
  { login: 'velvetvolt', favorite: false, visitedAgo: 2 * HOUR, lurkedAgo: 3 * HOUR },
  { login: 'whimsycoder', favorite: false, visitedAgo: null, lurkedAgo: null },
];

const DEMO_ALEX = [
  { login: 'lunarae', favorite: false, visitedAgo: 4 * HOUR, lurkedAgo: 5 * HOUR },
  { login: 'pixelpilot', favorite: true, visitedAgo: 9 * DAY, lurkedAgo: 12 * DAY },
  { login: 'mossy_mic', favorite: false, visitedAgo: 3 * DAY, lurkedAgo: 4 * HOUR },
  { login: 'kettlenerd', favorite: false, visitedAgo: null, lurkedAgo: null },
  { login: 'bytebaker', favorite: true, visitedAgo: 15 * DAY, lurkedAgo: 18 * DAY },
  { login: 'velvetvolt', favorite: false, visitedAgo: 7 * HOUR, lurkedAgo: 20 * HOUR },
  { login: 'whimsycoder', favorite: false, visitedAgo: 28 * DAY, lurkedAgo: null },
];

const DEMO_MIA_HANGOUTS = [
  { login: 'lunarae', startedAgo: 2 * DAY },
  { login: 'sproutshy', startedAgo: 1 * DAY },
  { login: 'velvetvolt', startedAgo: 2 * HOUR },
];

const DEMO_ALEX_HANGOUTS = [
  { login: 'lunarae', startedAgo: 35 * 60 * 1000 },
  { login: 'mossy_mic', startedAgo: 3 * DAY },
];

function watchlistFrom(defs, now) {
  return defs.map((def, index) => {
    const item = {
      login: def.login,
      favorite: Boolean(def.favorite),
      addedAt: new Date(now - (defs.length - index) * DAY - 3 * HOUR).toISOString(),
      lastVisitedAt: def.visitedAgo == null ? null : new Date(now - def.visitedAgo).toISOString(),
      lastLurkedAt: def.lurkedAgo == null ? null : new Date(now - def.lurkedAgo).toISOString(),
    };
    if (def.streamStreak) {
      item.streamStreak = {
        current: def.streamStreak.current,
        best: def.streamStreak.best,
        // An earlier stream, so a current live stream that ends without Watch resets the demo streak.
        lastStreamAt: new Date(now - 2 * DAY).toISOString(),
      };
    }
    return item;
  });
}

function historyFrom(defs, hangouts, now) {
  const events = [];
  for (const def of defs) {
    if (def.visitedAgo != null) {
      events.push({ type: 'visit', login: def.login, at: new Date(now - def.visitedAgo).toISOString() });
    }
    if (def.lurkedAgo != null) {
      events.push({ type: 'lurk', login: def.login, at: new Date(now - def.lurkedAgo).toISOString() });
    }
  }
  for (const hangout of hangouts) {
    events.push({ type: 'hangout', login: hangout.login, at: new Date(now - hangout.startedAgo).toISOString() });
  }
  return events.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

/** Seed two demo accounts, shared demo channels, and realistic timers. */
export function createDemoDb(now = Date.now()) {
  const db = emptyDb();
  db.seededAt = new Date(now).toISOString();

  DEMO_CHANNELS.forEach((def, index) => {
    db.channels[def.login] = {
      login: def.login,
      displayName: def.displayName,
      avatarUrl: makeAvatar(def.displayName, index),
      twitchId: null,
      isLive: def.isLive,
      liveStartedAt: def.isLive ? new Date(now - def.liveMinutes * 60 * 1000).toISOString() : null,
      liveTitle: def.liveTitle,
      gameName: def.gameName,
      viewerCount: def.viewerCount,
      avgSeconds: def.avgMinutes * 60,
      avgSamples: 6 + (index % 5),
      avgStartMinute: def.startMinute ?? null,
      avgStartSamples: def.startMinute == null ? 0 : 5 + (index % 4),
      isDemo: true,
      lastSyncedAt: new Date(now).toISOString(),
    };
  });

  // Demo accounts are only entered through the "Explore demo" button.
  // The random password keeps them from being usable through the normal login form.
  const demoPasswordHash = bcrypt.hashSync(`demo-${now}-${Math.random()}`, 8);

  db.users.push({
    id: 'demo-mia',
    username: 'mia',
    displayName: 'Mia Chen',
    avatarSeed: 4,
    avatarUrl: makeAvatar('Mia Chen', 4),
    passwordHash: demoPasswordHash,
    isDemo: true,
    alertMode: 'favorites',
    soundEnabled: true,
    notifyEnabled: true,
    theme: DEFAULT_THEME,
    watchlist: watchlistFrom(DEMO_MIA, now),
    hangout: null,
    lurks: [null, null],
    history: historyFrom(DEMO_MIA, DEMO_MIA_HANGOUTS, now),
    createdAt: new Date(now - 21 * DAY).toISOString(),
  });

  db.users.push({
    id: 'demo-alex',
    username: 'alex',
    displayName: 'Alex Rivera',
    avatarSeed: 2,
    avatarUrl: makeAvatar('Alex Rivera', 2),
    passwordHash: demoPasswordHash,
    isDemo: true,
    alertMode: 'all',
    soundEnabled: true,
    notifyEnabled: false,
    theme: DEFAULT_THEME,
    watchlist: watchlistFrom(DEMO_ALEX, now),
    hangout: { login: 'lunarae', startedAt: new Date(now - 35 * 60 * 1000).toISOString() },
    lurks: [null, null],
    history: historyFrom(DEMO_ALEX, DEMO_ALEX_HANGOUTS, now),
    createdAt: new Date(now - 9 * DAY).toISOString(),
  });

  return db;
}
