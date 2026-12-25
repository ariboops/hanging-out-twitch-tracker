// Unit checks for the weekly recap window, the bounded history list, and legacy backfill.
// Run: npm run test:recap
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  HISTORY_LIMIT,
  HISTORY_RETENTION_MS,
  RECAP_RANGES,
  RECAP_WINDOW_MS,
  appendHistory,
  historyLog,
  normalizeRecapRange,
  recapWindowStart,
  summarizeHistory,
  weeklyWrap,
} from '../shared/recap.mjs';
import { Store, backfillHistory, createDemoDb, emptyDb } from '../server/store.mjs';
import { getDemoAccountPayload } from './demo-account-fixture.mjs';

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

const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
const now = Date.parse('2026-12-24T12:00:00.000Z');
const at = (ms) => new Date(ms).toISOString();

check('missing history gives an empty recap', JSON.stringify(summarizeHistory(undefined, now)) === '{"hangouts":0,"friendsVisited":0}');
check('non-array history gives an empty recap', JSON.stringify(summarizeHistory({ events: [] }, now)) === '{"hangouts":0,"friendsVisited":0}');

const recap = summarizeHistory(
  [
    { type: 'hangout', login: 'a', at: at(now - 2 * DAY) },
    { type: 'visit', login: 'a', at: at(now - 2 * DAY) },
    { type: 'hangout', login: 'b', at: at(now - 1000) },
    { type: 'visit', login: 'b', at: at(now - 1000) },
    { type: 'visit', login: 'a', at: at(now - 500) },
    { type: 'visit', login: 'c', at: at(now - 6 * DAY) },
  ],
  now,
);
check('recap counts each hangout start in the last seven days', recap.hangouts === 2, JSON.stringify(recap));
check('recap counts each friend once even after repeat visits', recap.friendsVisited === 3, JSON.stringify(recap));

check(
  'a visit exactly at the seven-day boundary counts',
  summarizeHistory([{ type: 'visit', login: 'boundary', at: at(now - RECAP_WINDOW_MS) }], now).friendsVisited === 1,
);
check(
  'a visit older than seven days does not count',
  summarizeHistory([{ type: 'visit', login: 'old', at: at(now - RECAP_WINDOW_MS - 1) }], now).friendsVisited === 0,
);
check(
  'a future visit does not count',
  summarizeHistory([{ type: 'visit', login: 'future', at: at(now + 1) }], now).friendsVisited === 0,
);
const malformed = summarizeHistory(
  [
    null,
    { type: 'other', login: 'x', at: at(now - 1) },
    { type: 'visit', login: '', at: at(now - 1) },
    { type: 'visit', login: 'bad-date', at: 'not-a-date' },
  ],
  now,
);
check('unknown, empty, and malformed events do not count', malformed.hangouts === 0 && malformed.friendsVisited === 0, JSON.stringify(malformed));

const seeded = appendHistory(
  [
    { type: 'visit', login: 'too-old', at: at(now - HISTORY_RETENTION_MS - 1) },
    { type: 'visit', login: 'kept', at: at(now - 10 * DAY) },
  ],
  { type: 'hangout', login: 'new', at: at(now - 1000) },
  now,
);
check(
  'appending history drops entries older than the retention window',
  seeded.length === 2 && seeded[0].login === 'kept' && seeded[1].type === 'hangout' && seeded[1].login === 'new',
  JSON.stringify(seeded),
);
check('appended history uses an ISO timestamp', seeded[1]?.at === at(now - 1000), seeded[1]?.at);

const many = Array.from({ length: HISTORY_LIMIT }, (_, index) => ({
  type: 'visit',
  login: `friend_${index}`,
  at: at(now - (HISTORY_LIMIT - index) * 1000),
}));
const capped = appendHistory(many, { type: 'visit', login: 'newest', at: at(now) }, now);
check(
  'history stays within its size limit and keeps the newest events',
  capped.length === HISTORY_LIMIT && capped[0].login === 'friend_1' && capped.at(-1).login === 'newest',
  JSON.stringify({ length: capped.length, first: capped[0]?.login, last: capped.at(-1)?.login }),
);
check('invalid history events are ignored', appendHistory([], { type: 'bogus', login: 'a', at: at(now) }, now).length === 0);

const legacy = {
  watchlist: [
    { login: 'a', lastVisitedAt: at(now - 2 * DAY) },
    { login: 'old', lastVisitedAt: at(now - 70 * DAY) },
    { login: 'never', lastVisitedAt: null },
    { login: 'bad', lastVisitedAt: 'not-a-date' },
  ],
  hangout: { login: 'a', startedAt: at(now - 3 * DAY) },
};
backfillHistory(legacy, now);
check(
  'legacy accounts get history from saved visits and the active hangout',
  legacy.history.length === 2 &&
    legacy.history[0].type === 'hangout' &&
    legacy.history[0].login === 'a' &&
    legacy.history[1].type === 'visit' &&
    legacy.history[1].login === 'a',
  JSON.stringify(legacy.history),
);
const legacyRecap = summarizeHistory(legacy.history, now);
check('backfilled legacy history appears in the weekly recap', legacyRecap.hangouts === 1 && legacyRecap.friendsVisited === 1, JSON.stringify(legacyRecap));
const legacySnapshot = legacy.history;
legacy.watchlist.push({ login: 'new', lastVisitedAt: at(now - 1000) });
backfillHistory(legacy, now);
check('history backfill only runs when history storage is missing', legacy.history === legacySnapshot);

const liveNow = Date.now();
const legacyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ho-recap-legacy-'));
try {
  const legacyFile = path.join(legacyDir, 'app.json');
  fs.writeFileSync(
    legacyFile,
    JSON.stringify({
      users: [
        {
          id: 'legacy-user',
          watchlist: [{ login: 'a', lastVisitedAt: at(liveNow - 2 * DAY) }],
          hangout: { login: 'a', startedAt: at(liveNow - HOUR) },
        },
      ],
    }),
  );
  const loadedStore = new Store(legacyFile, emptyDb);
  const loadedUser = loadedStore.data.users.find((user) => user.id === 'legacy-user');
  const loadedRecap = summarizeHistory(loadedUser?.history, Date.now());
  check(
    'Store load backfills a legacy account without history storage',
    loadedRecap.hangouts === 1 && loadedRecap.friendsVisited === 1,
    JSON.stringify(loadedUser?.history),
  );
} finally {
  fs.rmSync(legacyDir, { recursive: true, force: true });
}

// ---------- Weekly wrap extras ----------
check('rolling and calendar are the supported recap ranges', RECAP_RANGES.join(',') === 'rolling,calendar');
check('unknown recap ranges fall back to rolling', normalizeRecapRange('monthly') === 'rolling' && normalizeRecapRange('calendar') === 'calendar');

const wrapNow = Date.parse('2026-12-24T12:00:00.000Z'); // Thursday
const wrapHistory = [
  { type: 'visit', login: 'zoe', at: at(wrapNow - DAY) },
  { type: 'visit', login: 'zoe', at: at(wrapNow - DAY + 60_000) },
  { type: 'visit', login: 'zoe', at: at(wrapNow - DAY + 120_000) },
  { type: 'visit', login: 'amy', at: at(wrapNow - 2 * DAY) },
  { type: 'visit', login: 'amy', at: at(wrapNow - 3 * HOUR) },
  { type: 'hangout', login: 'zoe', at: at(wrapNow - 2 * DAY + 300_000) },
  { type: 'hangout', login: 'amy', at: at(wrapNow - 3 * HOUR + 300_000) },
  { type: 'visit', login: 'old_friend', at: at(wrapNow - 10 * DAY) },
  { type: 'visit', login: 'newbie', at: at(wrapNow - 3 * HOUR + 600_000) },
  null,
  { type: 'visit', login: 'future', at: at(wrapNow + 60_000) },
];
const wrap = weeklyWrap(wrapHistory, wrapNow);
check(
  'weekly wrap counts hangouts and friends like the recap',
  wrap.hangouts === 2 && wrap.friendsVisited === 3,
  JSON.stringify(wrap),
);
check('weekly wrap picks the most visited friend as top friend', wrap.topFriend === 'zoe', JSON.stringify(wrap));
check('weekly wrap picks the friend first visited in the window as new friend', wrap.newFriend === 'amy', JSON.stringify(wrap));
check('weekly wrap counts a consecutive-day streak ending today', wrap.streakDays === 3, String(wrap.streakDays));
check(
  'weekly wrap reports the rolling range and its start time',
  wrap.range === 'rolling' && wrap.startsAt === at(wrapNow - RECAP_WINDOW_MS),
  JSON.stringify({ range: wrap.range, startsAt: wrap.startsAt }),
);

const tieWrap = weeklyWrap(
  [
    { type: 'visit', login: 'zoe', at: at(wrapNow - HOUR) },
    { type: 'visit', login: 'amy', at: at(wrapNow - HOUR) },
  ],
  wrapNow,
);
check('top friend ties break alphabetically', tieWrap.topFriend === 'amy', JSON.stringify(tieWrap));

const yesterdayOnly = weeklyWrap([{ type: 'visit', login: 'amy', at: at(wrapNow - DAY) }], wrapNow);
check('a streak still counts when the last visit was yesterday', yesterdayOnly.streakDays === 1, String(yesterdayOnly.streakDays));
const gappedDays = weeklyWrap(
  [
    { type: 'visit', login: 'amy', at: at(wrapNow - DAY) },
    { type: 'visit', login: 'amy', at: at(wrapNow - 3 * DAY) },
  ],
  wrapNow,
);
check('a gap breaks the streak', gappedDays.streakDays === 1, String(gappedDays.streakDays));
const emptyWrap = weeklyWrap([], wrapNow);
check(
  'an empty history gives an empty weekly wrap',
  emptyWrap.hangouts === 0 &&
    emptyWrap.friendsVisited === 0 &&
    emptyWrap.topFriend === null &&
    emptyWrap.newFriend === null &&
    emptyWrap.streakDays === 0,
  JSON.stringify(emptyWrap),
);

// Calendar weeks start Monday 00:00 UTC.
const mondayStart = Date.parse('2026-12-21T00:00:00.000Z');
check('calendar week starts on Monday at midnight UTC', recapWindowStart(wrapNow, 'calendar') === mondayStart, at(recapWindowStart(wrapNow, 'calendar')));
check(
  'calendar week on a Monday starts that same day',
  recapWindowStart(Date.parse('2026-12-21T05:00:00.000Z'), 'calendar') === mondayStart,
  at(recapWindowStart(Date.parse('2026-12-21T05:00:00.000Z'), 'calendar')),
);
const sundayNight = at(mondayStart - 60_000);
const mondayMorning = at(mondayStart);
const calendarHistory = [
  { type: 'visit', login: 'sunday_friend', at: sundayNight },
  { type: 'visit', login: 'monday_friend', at: mondayMorning },
  { type: 'hangout', login: 'sunday_friend', at: sundayNight },
];
const rollingCalendar = weeklyWrap(calendarHistory, wrapNow, { range: 'rolling' });
const calendarWrap = weeklyWrap(calendarHistory, wrapNow, { range: 'calendar' });
check(
  'rolling and calendar ranges differ on the same history',
  rollingCalendar.friendsVisited === 2 &&
    rollingCalendar.hangouts === 1 &&
    calendarWrap.friendsVisited === 1 &&
    calendarWrap.hangouts === 0,
  JSON.stringify({ rolling: rollingCalendar, calendar: calendarWrap }),
);
check(
  'calendar wrap starts on Monday and names its range',
  calendarWrap.range === 'calendar' && calendarWrap.startsAt === at(mondayStart) && calendarWrap.newFriend === 'monday_friend',
  JSON.stringify(calendarWrap),
);
check(
  'summarizeHistory follows the calendar range too',
  summarizeHistory(calendarHistory, wrapNow, 'calendar').friendsVisited === 1 &&
    summarizeHistory(calendarHistory, wrapNow, 'calendar').hangouts === 0,
);

// ---------- Hangout log ----------
const log = historyLog(wrapHistory, { now: wrapNow, limit: 4 });
check('hangout log returns newest events first and respects the limit', log.length === 4, JSON.stringify(log));
check(
  'hangout log keeps the event type, login and ISO time',
  log.every((event) => ['hangout', 'visit'].includes(event.type) && typeof event.login === 'string' && event.at === new Date(event.at).toISOString()) &&
    log.every((event, index) => index === 0 || Date.parse(log[index - 1].at) >= Date.parse(event.at)),
  JSON.stringify(log),
);
check(
  'hangout log skips malformed and future events',
  historyLog([...wrapHistory, { type: 'bogus', login: 'x', at: at(wrapNow - 1) }, { type: 'visit', login: '', at: at(wrapNow - 1) }], { now: wrapNow, limit: 100 }).every(
    (event) => event.login !== 'future' && event.login !== 'x' && event.login !== '',
  ),
);
check('hangout log of missing history is empty', historyLog(undefined, { now: wrapNow }).length === 0);

const demo = getDemoAccountPayload(now);
check(
  'the demo account seeds 3 hangouts and 5 friends visited this week',
  demo.weeklyRecap.hangouts === 3 && demo.weeklyRecap.friendsVisited === 5,
  JSON.stringify(demo.weeklyRecap),
);
check(
  'the demo account wrap includes top friend, new friend and streak fields',
  typeof demo.weeklyRecap.topFriend === 'string' &&
    typeof demo.weeklyRecap.newFriend === 'string' &&
    Number.isInteger(demo.weeklyRecap.streakDays) &&
    demo.weeklyRecap.range === 'rolling' &&
    typeof demo.weeklyRecap.startsAt === 'string',
  JSON.stringify(demo.weeklyRecap),
);
const demoAccount = createDemoDb(now).users.find((user) => user.id === 'demo-mia');
const demoHistory = demoAccount?.history;
check(
  'the demo history stores both hangout and visit events',
  Array.isArray(demoHistory) &&
    demoHistory.some((entry) => entry.type === 'hangout') &&
    demoHistory.some((entry) => entry.type === 'visit'),
  JSON.stringify({ events: demoHistory?.length }),
);

if (failures.length > 0) {
  console.log(`\n${failures.length} recap check(s) failed.`);
  process.exit(1);
}
console.log(`All ${passed} recap checks passed.`);
process.exit(0);
