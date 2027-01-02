import assert from 'node:assert/strict';
import {
  DEFAULT_RECOMMENDATION_SETTINGS,
  normalizeRecommendationSettings,
} from '../shared/recommend-settings.mjs';
import { getDemoAccountPayload } from './demo-account-fixture.mjs';
import { RECOMMENDATION_LIMIT, recommendStreamers } from '../src/lib/recommend.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_MIN_RATIO = DEFAULT_RECOMMENDATION_SETTINGS.minPercent / 100;
const DEFAULT_MAX_RATIO = DEFAULT_RECOMMENDATION_SETTINGS.maxPercent / 100;
const NOW = Date.parse('2026-12-24T12:00:00Z');
let passed = 0;

function check(name, fn) {
  try {
    fn();
  } catch (error) {
    console.error(`FAIL ${name}`);
    throw error;
  }
  passed += 1;
  console.log(`PASS ${name}`);
}

function streamer(login, options = {}) {
  const {
    liveMinutes = 200,
    avgMinutes = 240,
    visitedDays = null,
    lurkedDays = null,
    isLive = true,
    hasStart = true,
    visitedAt = null,
    lurkedAt = null,
  } = options;
  return {
    login,
    displayName: login,
    avatarUrl: '',
    isLive,
    liveStartedAt: hasStart ? new Date(NOW - liveMinutes * 60_000).toISOString() : null,
    liveTitle: null,
    gameName: null,
    viewerCount: 0,
    avgSeconds: avgMinutes ? avgMinutes * 60 : null,
    avgSamples: avgMinutes ? 5 : 0,
    favorite: false,
    addedAt: new Date(NOW - 60 * DAY_MS).toISOString(),
    lastVisitedAt: visitedAt ?? (visitedDays === null ? null : new Date(NOW - visitedDays * DAY_MS).toISOString()),
    lastLurkedAt: lurkedAt ?? (lurkedDays === null ? null : new Date(NOW - lurkedDays * DAY_MS).toISOString()),
  };
}

check('user example qualifies: 3h 20m live, 4h average, visited 14 days ago', () => {
  const picks = recommendStreamers([streamer('john', { liveMinutes: 200, avgMinutes: 240, visitedDays: 14 })], NOW);
  assert.equal(picks.length, 1);
  assert.equal(picks[0].streamer.login, 'john');
  assert.ok(Math.abs(picks[0].ratio - 200 / 240) < 1e-9);
  assert.ok(Math.abs(picks[0].daysSinceVisit - 14) < 1e-9);
});

check('recent visit, offline, early, long, missing average, missing start, and invalid dates are excluded', () => {
  const excluded = [
    streamer('recent', { visitedDays: 2 }),
    streamer('offline', { visitedDays: 14, isLive: false }),
    streamer('early', { liveMinutes: 190, avgMinutes: 240, visitedDays: 14 }),
    streamer('long', { liveMinutes: 290, avgMinutes: 240, visitedDays: 14 }),
    streamer('noavg', { avgMinutes: 0, visitedDays: 14 }),
    streamer('nostart', { visitedDays: 14, hasStart: false }),
    streamer('baddate', { visitedAt: 'not a date' }),
    streamer('futurevisit', { visitedAt: new Date(NOW + DAY_MS).toISOString() }),
    streamer('futurestart', { liveMinutes: -60, visitedDays: 14 }),
  ];
  assert.equal(recommendStreamers(excluded, NOW).length, 0);
});

check('the current hangout is never recommended', () => {
  const active = streamer('active', { visitedDays: 14 });
  assert.equal(recommendStreamers([active], NOW, 'active').length, 0);
  assert.equal(recommendStreamers([active], NOW, 'someone_else').length, 1);
});

check('80% and 120% of average are inclusive boundaries', () => {
  const low = streamer('low', { liveMinutes: 240 * DEFAULT_MIN_RATIO, avgMinutes: 240, visitedDays: 7 });
  const high = streamer('high', { liveMinutes: 240 * DEFAULT_MAX_RATIO, avgMinutes: 240, visitedDays: 7 });
  assert.equal(recommendStreamers([low, high], NOW).length, 2);
  const below = streamer('below', { liveMinutes: 240 * DEFAULT_MIN_RATIO - 0.5, avgMinutes: 240, visitedDays: 7 });
  const above = streamer('above', { liveMinutes: 240 * DEFAULT_MAX_RATIO + 0.5, avgMinutes: 240, visitedDays: 7 });
  assert.equal(recommendStreamers([below, above], NOW).length, 0);
});

check('the visit cutoff is 7+ days and never-visited counts as overdue', () => {
  assert.equal(DEFAULT_RECOMMENDATION_SETTINGS.minDays, 7);
  assert.equal(recommendStreamers([streamer('soon', { visitedDays: 6.9 })], NOW).length, 0);
  assert.equal(recommendStreamers([streamer('boundary', { visitedDays: 7 })], NOW).length, 1);
  const [never] = recommendStreamers([streamer('never', { visitedDays: null })], NOW);
  assert.equal(never.daysSinceVisit, null);
});

check('a custom visit cutoff changes who qualifies, including the exact boundary', () => {
  const settings = { minDays: 14 };
  assert.equal(recommendStreamers([streamer('fresh', { visitedDays: 10 })], NOW, null, settings).length, 0);
  assert.equal(recommendStreamers([streamer('due', { visitedDays: 14 })], NOW, null, settings).length, 1);
});

check('a custom live-length window applies both percent bounds inclusively', () => {
  const settings = { minPercent: 50, maxPercent: 150 };
  const early = streamer('early', { liveMinutes: 120, avgMinutes: 240, visitedDays: 14 });
  const late = streamer('late', { liveMinutes: 360, avgMinutes: 240, visitedDays: 14 });
  assert.equal(recommendStreamers([early, late], NOW, null, settings).length, 2);
  const below = streamer('below', { liveMinutes: 119, avgMinutes: 240, visitedDays: 14 });
  const above = streamer('above', { liveMinutes: 361, avgMinutes: 240, visitedDays: 14 });
  assert.equal(recommendStreamers([below, above], NOW, null, settings).length, 0);
});

check('never-visited streamers count only when the setting includes them', () => {
  const never = streamer('never', { visitedDays: null });
  const overdue = streamer('overdue', { visitedDays: 14 });
  const excluded = recommendStreamers([never, overdue], NOW, null, { includeNeverVisited: false });
  assert.deepEqual(
    excluded.map((pick) => pick.streamer.login),
    ['overdue'],
  );
  assert.equal(recommendStreamers([never], NOW, null, { includeNeverVisited: true }).length, 1);
});

check('turning the card off returns no recommendations', () => {
  assert.equal(recommendStreamers([streamer('due', { visitedDays: 14 })], NOW, null, { enabled: false }).length, 0);
});

check('recommendation settings keep valid values and repair missing or invalid ones', () => {
  assert.deepEqual(normalizeRecommendationSettings(undefined), {
    enabled: true,
    minDays: 7,
    minPercent: 80,
    maxPercent: 120,
    includeNeverVisited: true,
  });
  assert.deepEqual(
    normalizeRecommendationSettings({
      enabled: false,
      minDays: 14,
      minPercent: 60,
      maxPercent: 140,
      includeNeverVisited: false,
    }),
    { enabled: false, minDays: 14, minPercent: 60, maxPercent: 140, includeNeverVisited: false },
  );
  const repaired = normalizeRecommendationSettings({ minDays: 0, minPercent: 120, maxPercent: 80 });
  assert.equal(repaired.minDays, 7);
  assert.equal(repaired.minPercent, 80);
  assert.equal(repaired.maxPercent, 120);
});

check('closest to average wins, ties favor longer since last visit, and results cap at three', () => {
  const picks = recommendStreamers(
    [
      streamer('farther_never', { liveMinutes: 228, avgMinutes: 240, visitedDays: null }),
      streamer('almost_new', { liveMinutes: 235, avgMinutes: 240, visitedDays: 8 }),
      streamer('almost_old', { liveMinutes: 235, avgMinutes: 240, visitedDays: 20 }),
      streamer('exact', { liveMinutes: 240, avgMinutes: 240, visitedDays: 30 }),
      streamer('far', { liveMinutes: 192, avgMinutes: 240, visitedDays: 60 }),
    ],
    NOW,
  );
  assert.equal(RECOMMENDATION_LIMIT, 3);
  assert.equal(picks.length, RECOMMENDATION_LIMIT);
  assert.deepEqual(
    picks.map((pick) => pick.streamer.login),
    ['exact', 'almost_old', 'almost_new'],
  );
});

check('never-visited wins a closeness tie against a visited streamer', () => {
  const picks = recommendStreamers(
    [
      streamer('visited', { liveMinutes: 240, avgMinutes: 240, visitedDays: 30 }),
      streamer('never', { liveMinutes: 240, avgMinutes: 240, visitedDays: null }),
    ],
    NOW,
  );
  assert.deepEqual(
    picks.map((pick) => pick.streamer.login),
    ['never', 'visited'],
  );
});

check('fresh demo data shows the expected three recommendations in order', () => {
  const { streamers } = getDemoAccountPayload(NOW);
  const picks = recommendStreamers(streamers, NOW).map((pick) => pick.streamer.login);
  assert.deepEqual(picks, ['mossy_mic', 'kettlenerd', 'novacraft']);
});

check('lurk recommendations use last lurk time instead of last visit time', () => {
  const recentVisitOldLurk = streamer('lurker', { visitedDays: 1, lurkedDays: 14 });
  const recentLurkOldVisit = streamer('hanger', { visitedDays: 14, lurkedDays: 1 });
  const hangouts = recommendStreamers([recentVisitOldLurk, recentLurkOldVisit], NOW).map((p) => p.streamer.login);
  const lurks = recommendStreamers([recentVisitOldLurk, recentLurkOldVisit], NOW, null, undefined, { kind: 'lurk' }).map(
    (p) => p.streamer.login,
  );
  assert.deepEqual(hangouts, ['hanger']);
  assert.deepEqual(lurks, ['lurker']);
});

check('active hangouts and active lurks are excluded from both recommendation lists', () => {
  const one = streamer('one', { visitedDays: 14, lurkedDays: 14 });
  const two = streamer('two', { visitedDays: 14, lurkedDays: 14 });
  const three = streamer('three', { visitedDays: 14, lurkedDays: 14 });
  const all = [one, two, three];
  const hangoutPicks = recommendStreamers(all, NOW, 'one', undefined, { excludedLogins: ['two'] }).map(
    (p) => p.streamer.login,
  );
  const lurkPicks = recommendStreamers(all, NOW, 'one', undefined, { kind: 'lurk', excludedLogins: ['two'] }).map(
    (p) => p.streamer.login,
  );
  assert.deepEqual(hangoutPicks, ['three']);
  assert.deepEqual(lurkPicks, ['three']);
});

check('never-lurked friends follow includeNeverVisited and fresh demo lurk picks differ', () => {
  const neverLurked = streamer('never_lurked', { visitedDays: 1, lurkedDays: null });
  assert.equal(recommendStreamers([neverLurked], NOW, null, undefined, { kind: 'lurk' }).length, 1);
  assert.equal(
    recommendStreamers([neverLurked], NOW, null, { includeNeverVisited: false }, { kind: 'lurk' }).length,
    0,
  );
  const { streamers } = getDemoAccountPayload(NOW);
  const lurks = recommendStreamers(streamers, NOW, null, undefined, { kind: 'lurk' }).map(
    (pick) => pick.streamer.login,
  );
  assert.deepEqual(lurks, ['kettlenerd', 'novacraft']);
});

console.log(`All ${passed} recommendation checks passed.`);
