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
import {
  editStreamStreak,
  missLiveStream,
  normalizeStreamStreak,
  resetStreamStreak,
  validateStreakCounts,
  watchLiveStream,
} from '../shared/streaks.mjs';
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

check('missing history gives an empty recap', JSON.stringify(summarizeHistory(undefined, now)) === '{"hangouts":0,"lurks":0,"friendsVisited":0}');
check('non-array history gives an empty recap', JSON.stringify(summarizeHistory({ events: [] }, now)) === '{"hangouts":0,"lurks":0,"friendsVisited":0}');

const recap = summarizeHistory(
  [
    { type: 'hangout', login: 'a', at: at(now - 2 * DAY) },
    { type: 'visit', login: 'a', at: at(now - 2 * DAY) },
    { type: 'lurk', login: 'd', at: at(now - 3 * HOUR) },
    { type: 'hangout', login: 'b', at: at(now - 1000) },
    { type: 'visit', login: 'b', at: at(now - 1000) },
    { type: 'visit', login: 'a', at: at(now - 500) },
    { type: 'visit', login: 'c', at: at(now - 6 * DAY) },
  ],
  now,
);
check('recap counts each hangout start in the last seven days', recap.hangouts === 2, JSON.stringify(recap));
check('recap counts each lurk start separately from hangouts and visits', recap.lurks === 1 && recap.friendsVisited === 3, JSON.stringify(recap));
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
check('unknown, empty, and malformed events do not count', malformed.hangouts === 0 && malformed.lurks === 0 && malformed.friendsVisited === 0, JSON.stringify(malformed));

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
check(
  'appending a lurk event keeps its type and time',
  appendHistory([], { type: 'lurk', login: 'a', at: at(now) }, now)[0]?.type === 'lurk',
);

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
  { type: 'lurk', login: 'zoe', at: at(wrapNow - 4 * HOUR) },
  { type: 'visit', login: 'old_friend', at: at(wrapNow - 10 * DAY) },
  { type: 'visit', login: 'newbie', at: at(wrapNow - 3 * HOUR + 600_000) },
  null,
  { type: 'visit', login: 'future', at: at(wrapNow + 60_000) },
];
const wrap = weeklyWrap(wrapHistory, wrapNow);
check(
  'weekly wrap counts hangouts, lurks and friends like the recap',
  wrap.hangouts === 2 && wrap.lurks === 1 && wrap.friendsVisited === 3,
  JSON.stringify(wrap),
);
check('weekly wrap picks the most visited friend as top friend', wrap.topFriend === 'zoe', JSON.stringify(wrap));
check('weekly wrap picks the friend first visited in the window as new friend', wrap.newFriend === 'amy', JSON.stringify(wrap));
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

const emptyWrap = weeklyWrap([], wrapNow);
check(
  'an empty history gives an empty weekly wrap',
  emptyWrap.hangouts === 0 &&
    emptyWrap.lurks === 0 &&
    emptyWrap.friendsVisited === 0 &&
    emptyWrap.topFriend === null &&
    emptyWrap.newFriend === null,
  JSON.stringify(emptyWrap),
);

// ---------- Stream streaks ----------
const streamA = '2026-12-24T18:00:00.000Z';
const streamB = '2026-12-25T18:00:00.000Z';
const streamC = '2026-12-26T18:00:00.000Z';
const emptyStreak = normalizeStreamStreak(undefined);
check(
  'a missing stream streak starts at zero',
  emptyStreak.current === 0 && emptyStreak.best === 0 && emptyStreak.lastStreamAt === null,
  JSON.stringify(emptyStreak),
);
const firstStream = watchLiveStream(emptyStreak, streamA);
check(
  'watching the first live stream starts a 1-stream streak',
  firstStream.current === 1 && firstStream.best === 1 && firstStream.lastStreamAt === streamA,
  JSON.stringify(firstStream),
);
const sameStream = watchLiveStream(firstStream, streamA);
check(
  'watching the same live stream again keeps the streak',
  sameStream.current === 1 && sameStream.best === 1,
  JSON.stringify(sameStream),
);
const secondStream = watchLiveStream(firstStream, streamB);
check(
  'a new live stream extends the streak',
  secondStream.current === 2 && secondStream.best === 2 && secondStream.lastStreamAt === streamB,
  JSON.stringify(secondStream),
);
const afterMissed = missLiveStream({ current: 3, best: 5, lastStreamAt: streamA }, streamB);
check(
  'a stream that ends without Watch resets the streak but keeps the best',
  afterMissed.current === 0 && afterMissed.best === 5 && afterMissed.lastStreamAt === streamB,
  JSON.stringify(afterMissed),
);
const afterWatched = missLiveStream({ current: 3, best: 5, lastStreamAt: streamB }, streamB);
check(
  'a stream you watched does not reset the streak when it ends',
  afterWatched.current === 3 && afterWatched.best === 5,
  JSON.stringify(afterWatched),
);
const restarted = watchLiveStream(afterMissed, streamC);
check(
  'watching a later stream after a missed one starts again at 1 and keeps the best',
  restarted.current === 1 && restarted.best === 5 && restarted.lastStreamAt === streamC,
  JSON.stringify(restarted),
);
check(
  'an ended stream does not change a zero streak',
  missLiveStream(emptyStreak, streamB).current === 0 && missLiveStream(emptyStreak, streamB).best === 0,
);
check(
  'a streak without a valid stream time is rejected',
  normalizeStreamStreak({ current: 2, best: 4, lastStreamAt: 'not-a-date' }).current === 0 &&
    normalizeStreamStreak({ current: 2, best: 4 }).current === 0,
);
check(
  'a missing stream time is ignored when watching',
  watchLiveStream(firstStream, 'bad').current === 1 && watchLiveStream(firstStream, 'bad').lastStreamAt === streamA,
);
const resetStreak = resetStreamStreak({ current: 3, best: 5, lastStreamAt: streamB });
check(
  'a reset clears the current streak, keeps the best run and forgets the stream',
  resetStreak.current === 0 && resetStreak.best === 5 && resetStreak.lastStreamAt === null,
  JSON.stringify(resetStreak),
);
const afterReset = watchLiveStream(resetStreak, streamC);
check(
  'watching a live stream after a reset starts again at 1 and keeps the best',
  afterReset.current === 1 && afterReset.best === 5 && afterReset.lastStreamAt === streamC,
  JSON.stringify(afterReset),
);
check(
  'a reset of a missing streak gives zeros',
  resetStreamStreak(undefined).current === 0 && resetStreamStreak(undefined).best === 0,
);
const validCounts = validateStreakCounts(10000, 10000);
check(
  'valid streak counts pass without an arbitrary cap',
  !('error' in validCounts) && validCounts.current === 10000 && validCounts.best === 10000,
  JSON.stringify(validCounts),
);
check(
  'bad streak counts return clear errors',
  validateStreakCounts(-1, 2).error === 'Streak counts must be whole numbers, 0 or higher.' &&
    validateStreakCounts(1.5, 2).error === 'Streak counts must be whole numbers, 0 or higher.' &&
    validateStreakCounts(7, 4).error === 'Best must be at least the current streak.',
  JSON.stringify([validateStreakCounts(-1, 2), validateStreakCounts(1.5, 2), validateStreakCounts(7, 4)]),
);
const editedStreak = editStreamStreak({ current: 3, best: 5, lastStreamAt: streamB }, 4, 7, streamC);
check(
  'editing a streak sets both counts and keeps the last counted stream',
  editedStreak.current === 4 && editedStreak.best === 7 && editedStreak.lastStreamAt === streamB,
  JSON.stringify(editedStreak),
);
const editedFromZero = editStreamStreak({ current: 0, best: 2, lastStreamAt: null }, 2, 4, streamC);
check(
  'editing a zero streak starts a current streak with the fallback marker',
  editedFromZero.current === 2 && editedFromZero.best === 4 && editedFromZero.lastStreamAt === streamC,
  JSON.stringify(editedFromZero),
);
const editedToZero = editStreamStreak({ current: 3, best: 5, lastStreamAt: streamB }, 0, 5, streamC);
check(
  'editing current to zero keeps the best run and clears the stream time',
  editedToZero.current === 0 && editedToZero.best === 5 && editedToZero.lastStreamAt === null,
  JSON.stringify(editedToZero),
);
const liveStart = '2026-12-27T19:00:00.000Z';
const editedBeforeLive = editStreamStreak({ current: 0, best: 2, lastStreamAt: null }, 3, 3, streamC);
const watchedAfterEdit = watchLiveStream(editedBeforeLive, liveStart);
const missedAfterEdit = missLiveStream(editedBeforeLive, liveStart);
check(
  'a manual edit does not count a live stream before Watch',
  editedBeforeLive.current === 3 &&
    watchedAfterEdit.current === 4 &&
    missedAfterEdit.current === 0 &&
    missedAfterEdit.best === 3,
  JSON.stringify({ edited: editedBeforeLive, watched: watchedAfterEdit, missed: missedAfterEdit }),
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
  log.every((event) => ['hangout', 'lurk', 'visit'].includes(event.type) && typeof event.login === 'string' && event.at === new Date(event.at).toISOString()) &&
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
  'the demo account seeds 3 hangouts, 3 lurks and 5 friends visited this week',
  demo.weeklyRecap.hangouts === 3 && demo.weeklyRecap.lurks === 3 && demo.weeklyRecap.friendsVisited === 5,
  JSON.stringify(demo.weeklyRecap),
);
check(
  'the demo account wrap includes top friend, new friend and range fields',
  typeof demo.weeklyRecap.topFriend === 'string' &&
    typeof demo.weeklyRecap.newFriend === 'string' &&
    demo.weeklyRecap.range === 'rolling' &&
    typeof demo.weeklyRecap.startsAt === 'string',
  JSON.stringify(demo.weeklyRecap),
);
check(
  'the demo account starts with seeded stream streaks',
  demo.streamers.find((streamer) => streamer.login === 'pixelpilot')?.streamStreak === 3 &&
    demo.streamers.find((streamer) => streamer.login === 'pixelpilot')?.streamStreakBest === 5 &&
    demo.streamers.find((streamer) => streamer.login === 'lunarae')?.streamStreak === 2 &&
    demo.streamers.find((streamer) => streamer.login === 'kettlenerd')?.streamStreak === 2 &&
    demo.streamers.find((streamer) => streamer.login === 'mossy_mic')?.streamStreak === 0 &&
    demo.streamers.every(
      (streamer) => Number.isInteger(streamer.streamStreak) && Number.isInteger(streamer.streamStreakBest),
    ),
  JSON.stringify(
    demo.streamers
      .filter((streamer) => streamer.streamStreak > 0)
      .map((streamer) => [streamer.login, streamer.streamStreak, streamer.streamStreakBest]),
  ),
);
const demoAccount = createDemoDb(now).users.find((user) => user.id === 'demo-mia');
const demoHistory = demoAccount?.history;
check(
  'the demo history stores hangout, lurk and visit events separately',
  Array.isArray(demoHistory) &&
    demoHistory.some((entry) => entry.type === 'hangout') &&
    demoHistory.some((entry) => entry.type === 'lurk') &&
    demoHistory.some((entry) => entry.type === 'visit'),
  JSON.stringify({ events: demoHistory?.length }),
);
check(
  'the demo account tracks last lurk separately from last hangout',
  demo.streamers.some((streamer) => streamer.lastLurkedAt && streamer.lastLurkedAt !== streamer.lastVisitedAt),
  JSON.stringify(demo.streamers.map((s) => [s.login, s.lastVisitedAt, s.lastLurkedAt])),
);

if (failures.length > 0) {
  console.log(`\n${failures.length} recap check(s) failed.`);
  process.exit(1);
}
console.log(`All ${passed} recap checks passed.`);
process.exit(0);
