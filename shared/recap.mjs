// Weekly recap history. Each user keeps a small list of timestamped events:
// "hangout" marks the start of a hangout, "lurk" marks the start of a lurk, and "visit" marks a friend visit.
export const RECAP_WINDOW_DAYS = 7;
export const RECAP_WINDOW_MS = RECAP_WINDOW_DAYS * 24 * 60 * 60 * 1000;
export const HISTORY_RETENTION_DAYS = 60;
export const HISTORY_RETENTION_MS = HISTORY_RETENTION_DAYS * 24 * 60 * 60 * 1000;
export const HISTORY_LIMIT = 1000;
export const RECAP_RANGES = ['rolling', 'calendar'];

export function normalizeRecapRange(value) {
  return value === 'calendar' ? 'calendar' : 'rolling';
}

/** Start of the recap window. "rolling" is the last seven days; "calendar" starts Monday 00:00 UTC. */
export function recapWindowStart(now = Date.now(), range = 'rolling') {
  if (normalizeRecapRange(range) === 'calendar') {
    const date = new Date(now);
    const daysSinceMonday = (date.getUTCDay() + 6) % 7;
    return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() - daysSinceMonday);
  }
  return now - RECAP_WINDOW_MS;
}

const EVENT_TYPES = new Set(['hangout', 'lurk', 'visit']);

function readEvent(entry, now) {
  if (!entry || typeof entry !== 'object') return null;
  const at = Date.parse(entry.at);
  if (!Number.isFinite(at) || at > now) return null;
  if (!EVENT_TYPES.has(entry.type)) return null;
  if (typeof entry.login !== 'string' || !entry.login) return null;
  return { type: entry.type, login: entry.login, at, iso: new Date(at).toISOString() };
}

/** Count hangouts started, lurks started, and unique friends visited in the recap window. */
export function summarizeHistory(history, now = Date.now(), range = 'rolling') {
  const recap = { hangouts: 0, lurks: 0, friendsVisited: 0 };
  if (!Array.isArray(history)) return recap;
  const cutoff = recapWindowStart(now, range);
  const friends = new Set();
  for (const entry of history) {
    const event = readEvent(entry, now);
    if (!event || event.at < cutoff) continue;
    if (event.type === 'hangout') recap.hangouts += 1;
    else if (event.type === 'lurk') recap.lurks += 1;
    else friends.add(event.login);
  }
  recap.friendsVisited = friends.size;
  return recap;
}

/** Weekly details: top friend and a friend first visited in the window. */
export function weeklyWrap(history, now = Date.now(), { range = 'rolling' } = {}) {
  const normalizedRange = normalizeRecapRange(range);
  const cutoff = recapWindowStart(now, normalizedRange);
  const wrap = {
    hangouts: 0,
    lurks: 0,
    friendsVisited: 0,
    topFriend: null,
    newFriend: null,
    range: normalizedRange,
    startsAt: new Date(cutoff).toISOString(),
  };
  if (!Array.isArray(history)) return wrap;
  const friends = new Set();
  const visitCounts = new Map();
  const firstVisit = new Map();
  for (const entry of history) {
    const event = readEvent(entry, now);
    if (!event) continue;
    if (event.type === 'visit') {
      const previous = firstVisit.get(event.login);
      if (previous === undefined || event.at < previous) firstVisit.set(event.login, event.at);
    }
    if (event.at < cutoff) continue;
    if (event.type === 'hangout') {
      wrap.hangouts += 1;
    } else if (event.type === 'lurk') {
      wrap.lurks += 1;
    } else {
      friends.add(event.login);
      visitCounts.set(event.login, (visitCounts.get(event.login) ?? 0) + 1);
    }
  }
  wrap.friendsVisited = friends.size;

  let top = null;
  for (const [login, count] of visitCounts) {
    if (!top || count > top.count || (count === top.count && login.localeCompare(top.login) < 0)) {
      top = { login, count };
    }
  }
  wrap.topFriend = top?.login ?? null;

  let newest = null;
  for (const [login, first] of firstVisit) {
    if (first < cutoff || !friends.has(login)) continue;
    if (newest === null || first < newest.at || (first === newest.at && login.localeCompare(newest.login) < 0)) {
      newest = { login, at: first };
    }
  }
  wrap.newFriend = newest?.login ?? null;
  return wrap;
}

/** Newest-first slice of stored events for the hangout log. */
export function historyLog(history, { now = Date.now(), limit = 60 } = {}) {
  if (!Array.isArray(history)) return [];
  const events = [];
  for (const entry of history) {
    const event = readEvent(entry, now);
    if (event) events.push({ type: event.type, login: event.login, at: event.iso });
  }
  events.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  return events.slice(0, Math.max(0, limit));
}

/** Add one history event and drop entries older than the retention window. */
export function appendHistory(history, event, now = Date.now()) {
  const cutoff = now - HISTORY_RETENTION_MS;
  const kept = (Array.isArray(history) ? history : []).filter((entry) => {
    if (!entry || typeof entry !== 'object') return false;
    const at = Date.parse(entry.at);
    return Number.isFinite(at) && at >= cutoff && at <= now;
  });
  if (
    event &&
    EVENT_TYPES.has(event.type) &&
    typeof event.login === 'string' &&
    event.login
  ) {
    const at = Date.parse(event.at);
    kept.push({
      type: event.type,
      login: event.login,
      at: new Date(Number.isFinite(at) ? at : now).toISOString(),
    });
  }
  return kept.slice(-HISTORY_LIMIT);
}
