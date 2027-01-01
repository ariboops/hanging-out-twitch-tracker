// Small API smoke test. Run against a disposable server:
//   DATA_DIR=/tmp/ho-api-test node server/index.mjs --prod --host 127.0.0.1 --port 3101
//   node scripts/api-smoke.mjs http://127.0.0.1:3101
import fs from 'node:fs';

const base = process.argv[2] || 'http://127.0.0.1:3101';
const appVersion = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
let failures = 0;

function check(name, condition, extra = '') {
  if (condition) {
    console.log(`PASS ${name}`);
  } else {
    failures += 1;
    console.log(`FAIL ${name}${extra ? ` — ${extra}` : ''}`);
  }
}

function makeClient() {
  let cookie = '';
  return {
    get cookie() {
      return cookie;
    },
    async call(path, { method = 'GET', body } = {}) {
      const response = await fetch(`${base}/api${path}`, {
        method,
        headers: {
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...(cookie ? { Cookie: cookie } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: 'manual',
      });
      const setCookie = response.headers.getSetCookie?.() || [];
      for (const entry of setCookie) {
        const pair = entry.split(';')[0];
        if (pair.startsWith('ho_session=')) cookie = pair;
      }
      const type = response.headers.get('content-type') || '';
      const data = type.includes('json') ? await response.json() : await response.text();
      return { status: response.status, data, headers: response.headers };
    },
  };
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const demo = makeClient();

let res = await demo.call('/meta');
check('meta reports demo mode', res.status === 200 && res.data.mode === 'demo' && res.data.demoAvailable === true);
res = await demo.call('/auth/demo', { method: 'POST' });
check('demo sign-in works with profile picture', res.status === 200 && res.data.user.username === 'mia' && res.data.user.avatarUrl.startsWith('data:image/svg+xml'));

res = await demo.call('/watchlist');
const initial = res.data;
check('demo watchlist has 12 streamers', res.status === 200 && initial.streamers.length === 12, `got ${initial.streamers?.length}`);
check('demo watchlist has 5 live streamers', initial.streamers.filter((streamer) => streamer.isLive).length === 5);
check('demo streamers include average length and visit history', initial.streamers.every((streamer) => streamer.avgSeconds > 0) && initial.streamers.some((streamer) => streamer.lastVisitedAt === null));
check(
  'demo streamers include seeded stream streaks',
  initial.streamers.every((streamer) => Number.isInteger(streamer.streamStreak) && Number.isInteger(streamer.streamStreakBest)) &&
    initial.streamers.find((streamer) => streamer.login === 'pixelpilot')?.streamStreak === 3 &&
    initial.streamers.find((streamer) => streamer.login === 'pixelpilot')?.streamStreakBest === 5 &&
    initial.streamers.find((streamer) => streamer.login === 'lunarae')?.streamStreak === 2 &&
    initial.streamers.find((streamer) => streamer.login === 'kettlenerd')?.streamStreak === 2 &&
    initial.streamers.find((streamer) => streamer.login === 'mossy_mic')?.streamStreak === 0,
  JSON.stringify(initial.streamers.filter((streamer) => streamer.streamStreak > 0).map((streamer) => [streamer.login, streamer.streamStreak, streamer.streamStreakBest])),
);
check('payload carries signed-in user', initial.user.displayName === 'Mia Chen');
check(
  'demo starts with the seeded weekly recap',
  initial.weeklyRecap?.hangouts === 3 && initial.weeklyRecap?.friendsVisited === 5,
  JSON.stringify(initial.weeklyRecap),
);

const before = initial.streamers.find((streamer) => streamer.login === 'lunarae');
res = await demo.call('/watchlist/lunarae/watch', { method: 'POST' });
check('watch returns exact copyable statement', res.data.statement === 'currently hanging out at https://twitch.tv/lunarae', res.data.statement);
check('watch marks the streamer visited', Boolean(res.data.streamer.lastVisitedAt) && res.data.streamer.lastVisitedAt !== before.lastVisitedAt);
check(
  'watching a live streamer counts that live stream',
  res.data.streamer.streamStreak === 3 && res.data.streamer.streamStreakBest === 3,
  JSON.stringify({ streak: res.data.streamer.streamStreak, best: res.data.streamer.streamStreakBest }),
);
const firstHangoutStart = res.data.hangout.startedAt;
check('watch starts a hangout', res.data.hangout.login === 'lunarae' && Boolean(firstHangoutStart));
check(
  'starting a hangout updates the weekly recap',
  res.data.weeklyRecap?.hangouts === 4 && res.data.weeklyRecap?.friendsVisited === 5,
  JSON.stringify(res.data.weeklyRecap),
);

await wait(1100);
res = await demo.call('/watchlist/lunarae/watch', { method: 'POST' });
check('watching the same streamer keeps the timer start', res.data.hangout.startedAt === firstHangoutStart);
check('watching again refreshes last visit', res.data.streamer.lastVisitedAt !== before.lastVisitedAt);
check(
  'watching the same live stream again does not add another stream',
  res.data.streamer.streamStreak === 3,
  String(res.data.streamer.streamStreak),
);
check(
  'watching the same streamer again does not add another hangout',
  res.data.weeklyRecap?.hangouts === 4 && res.data.weeklyRecap?.friendsVisited === 5,
  JSON.stringify(res.data.weeklyRecap),
);

res = await demo.call('/watchlist/pixelpilot/watch', { method: 'POST' });
check('watching someone new switches hangout', res.data.hangout.login === 'pixelpilot' && res.data.hangout.startedAt !== firstHangoutStart && res.data.statement === 'currently hanging out at https://twitch.tv/pixelpilot');
check(
  'switching to another friend adds one hangout',
  res.data.weeklyRecap?.hangouts === 5 && res.data.weeklyRecap?.friendsVisited === 5,
  JSON.stringify(res.data.weeklyRecap),
);
check(
  'watching another live friend extends their streak and keeps the best',
  res.data.streamer.streamStreak === 4 && res.data.streamer.streamStreakBest === 5,
  JSON.stringify({ streak: res.data.streamer.streamStreak, best: res.data.streamer.streamStreakBest }),
);

const beforeMossy = (await demo.call('/watchlist')).data.streamers.find((streamer) => streamer.login === 'mossy_mic');
await wait(20);
res = await demo.call('/watchlist/mossy_mic/visit', { method: 'POST' });
check('mark visited updates last visited', res.data.streamer.lastVisitedAt !== beforeMossy.lastVisitedAt);
check(
  'marking a live friend visited does not count a stream',
  res.data.streamer.streamStreak === 0,
  String(res.data.streamer.streamStreak),
);
check(
  'marking a friend visited updates the weekly recap',
  res.data.weeklyRecap?.hangouts === 5 && res.data.weeklyRecap?.friendsVisited === 6,
  JSON.stringify(res.data.weeklyRecap),
);
res = await demo.call('/watchlist');
check('mark visited does not change current hangout', res.data.hangout.login === 'pixelpilot');

res = await demo.call('/watchlist/orbitollie', { method: 'PATCH', body: { favorite: false } });
check('favorite can be removed', res.data.streamer.favorite === false);
res = await demo.call('/watchlist/orbitollie', { method: 'PATCH', body: { favorite: true } });
check('favorite can be added back', res.data.streamer.favorite === true);
res = await demo.call('/watchlist/orbitollie', { method: 'PATCH', body: { nickname: '  Orbit   Buddy  ' } });
check(
  'a streamer nickname saves without changing the Twitch name',
  res.status === 200 &&
    res.data.streamer.nickname === 'Orbit Buddy' &&
    res.data.streamer.displayName === 'Orbit Ollie' &&
    res.data.undo?.label === 'Changed nickname for Orbit Ollie',
  JSON.stringify({ streamer: res.data.streamer, undo: res.data.undo, error: res.data.error }),
);
res = await demo.call('/watchlist/orbitollie', { method: 'PATCH', body: { favorite: true, nickname: 'Both' } });
check('a watchlist update cannot mix favorite and nickname', res.status === 400);
res = await demo.call('/watchlist/orbitollie', { method: 'PATCH', body: { nickname: 'x'.repeat(41) } });
check('a nickname is limited to 40 characters', res.status === 400);
res = await demo.call('/watchlist/orbitollie', { method: 'PATCH', body: { favorite: false } });
check(
  'favorite undo labels use the nickname when one is set',
  res.status === 200 &&
    res.data.streamer.nickname === 'Orbit Buddy' &&
    res.data.streamer.favorite === false &&
    res.data.undo?.label === 'Removed Orbit Buddy from favorites',
  JSON.stringify({ streamer: res.data.streamer, undo: res.data.undo }),
);
res = await demo.call('/watchlist/orbitollie', { method: 'PATCH', body: { favorite: true } });
check(
  'favorite can be added back with the nickname kept',
  res.status === 200 &&
    res.data.streamer.favorite === true &&
    res.data.streamer.nickname === 'Orbit Buddy' &&
    res.data.undo?.label === 'Added Orbit Buddy to favorites',
  JSON.stringify({ streamer: res.data.streamer, undo: res.data.undo }),
);

res = await demo.call('/watchlist', { method: 'POST', body: { channel: 'https://twitch.tv/NewFriend' } });
check('add accepts a full Twitch link', res.status === 201 && res.data.streamer.login === 'newfriend' && res.data.streamer.displayName === 'NewFriend');
check('new channel is offline with no average yet', res.data.streamer.isLive === false && res.data.streamer.avgSeconds === null);
res = await demo.call('/watchlist', { method: 'POST', body: { channel: 'newfriend' } });
check('adding a duplicate is rejected with 409', res.status === 409);

res = await demo.call('/watchlist/import', { method: 'POST', body: { text: 'newfriend\nanother_one, lunarae\nsecond_friend, !!' } });
check('paste import adds new names and skips existing ones', res.status === 200 && res.data.added.length === 2 && res.data.added.includes('another_one') && res.data.added.includes('second_friend') && res.data.skipped.includes('newfriend') && res.data.skipped.includes('lunarae'), JSON.stringify({ added: res.data.added, skipped: res.data.skipped }));

res = await demo.call('/watchlist/newfriend', { method: 'DELETE' });
check('remove deletes the streamer', res.status === 200 && res.data.streamers.every((streamer) => streamer.login !== 'newfriend'));
res = await demo.call('/watchlist/newfriend', { method: 'DELETE' });
check('removing a missing streamer returns 404', res.status === 404);

res = await demo.call('/me', { method: 'PATCH', body: { displayName: 'Mia Rose', avatarSeed: 3, alertMode: 'all', soundEnabled: false, notifyEnabled: false } });
check('profile and alert settings save', res.status === 200 && res.data.user.displayName === 'Mia Rose' && res.data.user.avatarSeed === 3 && res.data.user.alertMode === 'all' && res.data.user.soundEnabled === false);
res = await demo.call('/me', { method: 'PATCH', body: { recommendations: { enabled: false, minDays: 10, minPercent: 70, maxPercent: 130, includeNeverVisited: false } } });
check('recommendation settings save', res.status === 200 && res.data.user.recommendations?.enabled === false && res.data.user.recommendations?.minDays === 10 && res.data.user.recommendations?.minPercent === 70 && res.data.user.recommendations?.maxPercent === 130 && res.data.user.recommendations?.includeNeverVisited === false, JSON.stringify(res.data.user?.recommendations));
res = await demo.call('/me', { method: 'PATCH', body: { recommendations: { minDays: 0 } } });
check('invalid recommendation cutoff is rejected', res.status === 400);

// History extras, recap range, backup and update checks.
res = await demo.call('/history');
check(
  'history returns the weekly wrap and a hangout log',
  res.status === 200 &&
    typeof res.data.wrap?.topFriend === 'string' &&
    typeof res.data.wrap?.newFriend === 'string' &&
    res.data.wrap?.range === 'rolling' &&
    Array.isArray(res.data.events) &&
    res.data.events.length > 0 &&
    res.data.retentionDays === 60,
  JSON.stringify({ wrap: res.data.wrap, events: res.data.events?.length }),
);
res = await demo.call('/me', { method: 'PATCH', body: { recapRange: 'calendar' } });
check('recap range saves', res.status === 200 && res.data.user.recapRange === 'calendar');
res = await demo.call('/history');
check('calendar recap reports its range', res.data.wrap?.range === 'calendar' && typeof res.data.wrap?.startsAt === 'string');
res = await demo.call('/me', { method: 'PATCH', body: { recapRange: 'monthly' } });
check('an invalid recap range is rejected', res.status === 400);
res = await demo.call('/me', { method: 'PATCH', body: { recapRange: 'rolling', launchAtLogin: true } });
check('startup setting saves', res.status === 200 && res.data.user.launchAtLogin === true && res.data.user.recapRange === 'rolling');
res = await demo.call('/me', { method: 'PATCH', body: { launchAtLogin: 'yes' } });
check('an invalid startup setting is rejected', res.status === 400);
res = await demo.call('/watchlist/export');
check(
  'watchlist export returns a downloadable backup',
  res.status === 200 &&
    res.data.app === 'hanging-out' &&
    res.data.version === 1 &&
    res.data.streamers.length === 14 &&
    res.data.streamers.some((streamer) => streamer.login === 'orbitollie' && streamer.nickname === 'Orbit Buddy') &&
    res.data.streamers.find((streamer) => streamer.login === 'pixelpilot')?.streamStreak?.current === 4 &&
    res.data.streamers.find((streamer) => streamer.login === 'pixelpilot')?.streamStreak?.best === 5 &&
    res.data.streamers.find((streamer) => streamer.login === 'lunarae')?.streamStreak?.current === 3 &&
    res.data.streamers.every(
      (streamer) =>
        typeof streamer.login === 'string' &&
        typeof streamer.favorite === 'boolean' &&
        (streamer.nickname === null || typeof streamer.nickname === 'string') &&
        typeof streamer.streamStreak?.current === 'number' &&
        typeof streamer.streamStreak?.best === 'number',
    ),
  JSON.stringify({ status: res.status, count: res.data.streamers?.length }),
);
res = await demo.call('/update');
check(
  'update check uses the default feed and reports the current version',
  res.status === 200 &&
    res.data.currentVersion === appVersion &&
    res.data.configured === true &&
    typeof res.data.latestVersion === 'string' &&
    typeof res.data.updateAvailable === 'boolean' &&
    !res.data.error,
  JSON.stringify(res.data),
);

res = await demo.call('/demo/toggle-live', { method: 'POST' });
check('demo can simulate a channel going live', res.status === 200 && res.data.toggled && res.data.streamers.find((streamer) => streamer.login === res.data.toggled.login).isLive === true, JSON.stringify(res.data.toggled));
const simulatedLogin = res.data.toggled?.login;
res = await demo.call('/sync', { method: 'POST' });
check('sync keeps simulated live state', res.status === 200 && res.data.streamers.find((streamer) => streamer.login === simulatedLogin).isLive === true);

res = await demo.call('/twitch/import/start');
check('Twitch import explains missing keys with 503', res.status === 503 && /TWITCH_CLIENT_ID/.test(res.data.error));

// A second account proves that watchlists, hangouts and preferences are separate.
const other = makeClient();
res = await other.call('/auth/register', { method: 'POST', body: { username: 'tester_two', displayName: 'Tester Two', password: 'a-good-password', avatarSeed: 2 } });
check('a new account can register', res.status === 201 && res.data.user.username === 'tester_two' && res.data.user.avatarSeed === 2);
res = await other.call('/auth/register', { method: 'POST', body: { username: 'tester_two', displayName: 'Copycat', password: 'a-good-password' } });
check('duplicate usernames are rejected', res.status === 409);
res = await other.call('/watchlist');
check('a new account starts with an empty watchlist', res.status === 200 && res.data.streamers.length === 0 && res.data.hangout === null);
check(
  'a new account starts with an empty weekly recap',
  res.data.weeklyRecap?.hangouts === 0 && res.data.weeklyRecap?.friendsVisited === 0,
  JSON.stringify(res.data.weeklyRecap),
);
res = await other.call('/watchlist', { method: 'POST', body: { channel: 'lunarae' } });
check('the new account can add a channel', res.status === 201 && res.data.streamers.length === 1);
res = await other.call('/watchlist/restore', {
  method: 'POST',
  body: {
    streamers: [
      { login: 'lunarae', favorite: true },
      { login: 'pixelpilot', favorite: true },
      { login: 'lunarae', favorite: false },
      { login: 'fresh_friend', displayName: 'Fresh Friend', favorite: false, nickname: 'Fresh Pal' },
    ],
  },
});
check(
  'restore adds missing channels and updates favorites',
  res.status === 200 &&
    res.data.added.length === 2 &&
    res.data.added.includes('pixelpilot') &&
    res.data.added.includes('fresh_friend') &&
    res.data.updated.length === 1 &&
    res.data.updated[0] === 'lunarae' &&
    res.data.streamers.length === 3 &&
    res.data.streamers.find((streamer) => streamer.login === 'lunarae')?.favorite === true &&
    res.data.streamers.find((streamer) => streamer.login === 'pixelpilot')?.favorite === true &&
    res.data.streamers.find((streamer) => streamer.login === 'fresh_friend')?.displayName === 'Fresh Friend' &&
    res.data.streamers.find((streamer) => streamer.login === 'fresh_friend')?.nickname === 'Fresh Pal' &&
    res.data.undo?.label === 'Restored 3 channels',
  JSON.stringify({ added: res.data.added, updated: res.data.updated, undo: res.data.undo, error: res.data.error }),
);
res = await other.call('/watchlist/restore', { method: 'POST', body: { streamers: 'nope' } });
check('restore rejects a file with no streamer list', res.status === 400);
res = await other.call('/undo', { method: 'POST' });
check(
  'restore can be undone',
  res.status === 200 &&
    res.data.undoneLabel === 'Restored 3 channels' &&
    res.data.streamers.length === 1 &&
    res.data.streamers[0].favorite === false &&
    Boolean(res.data.undo?.label),
  JSON.stringify({ label: res.data.undoneLabel, streamers: res.data.streamers?.map((streamer) => [streamer.login, streamer.favorite]) }),
);
res = await other.call('/watchlist/lunarae/watch', { method: 'POST' });
check('the new account has its own hangout', res.data.hangout.login === 'lunarae');
check(
  'the new account weekly recap counts its first hangout',
  res.data.weeklyRecap?.hangouts === 1 && res.data.weeklyRecap?.friendsVisited === 1,
  JSON.stringify(res.data.weeklyRecap),
);
check('watch response includes its undo label', res.data.undo?.label === 'Watched Luna Rae', JSON.stringify(res.data.undo));

res = await demo.call('/watchlist');
check(
  'the demo account list and nickname are unchanged by the new account',
  res.data.streamers.length === 14 &&
    res.data.hangout.login === 'pixelpilot' &&
    res.data.streamers.find((streamer) => streamer.login === 'orbitollie')?.nickname === 'Orbit Buddy',
  `${res.data.streamers.length} streamers, hangout ${res.data.hangout?.login}`,
);
res = await other.call('/watchlist');
check('the new account list is unchanged by the demo account', res.data.streamers.length === 1 && res.data.hangout.login === 'lunarae');

res = await other.call('/watchlist');
check(
  'watch undo survives a reload',
  res.status === 200 &&
    res.data.hangout?.login === 'lunarae' &&
    res.data.undo?.label === 'Watched Luna Rae' &&
    res.data.weeklyRecap?.hangouts === 1 &&
    res.data.weeklyRecap?.friendsVisited === 1,
  JSON.stringify(res.data.undo),
);
res = await other.call('/undo', { method: 'POST' });
const watchedTarget = res.data.streamers?.find((streamer) => streamer.login === 'lunarae');
check(
  'undo watch restores the visit and hangout',
  res.status === 200 &&
    res.data.undoneLabel === 'Watched Luna Rae' &&
    res.data.hangout === null &&
    watchedTarget?.lastVisitedAt === null &&
    Boolean(res.data.undo?.label),
  JSON.stringify({ label: res.data.undoneLabel, hangout: res.data.hangout }),
);
check(
  'undo watch restores the weekly recap',
  res.data.weeklyRecap?.hangouts === 0 && res.data.weeklyRecap?.friendsVisited === 0,
  JSON.stringify(res.data.weeklyRecap),
);
res = await other.call('/watchlist/lunarae/watch', { method: 'POST' });
check(
  'watch can start again after undo',
  res.status === 200 &&
    res.data.hangout?.login === 'lunarae' &&
    res.data.weeklyRecap?.hangouts === 1 &&
    res.data.weeklyRecap?.friendsVisited === 1,
  JSON.stringify(res.data.weeklyRecap),
);

res = await other.call('/watchlist/lunarae', { method: 'PATCH', body: { favorite: true } });
check(
  'favorite can be set before the undo tests',
  res.status === 200 && res.data.streamer.favorite === true && res.data.undo?.label === 'Added Luna Rae to favorites',
  JSON.stringify(res.data.undo),
);
res = await other.call('/watchlist');
check('undo state is included in the watchlist payload', res.data.undo?.label === 'Added Luna Rae to favorites', JSON.stringify(res.data.undo));
res = await other.call('/watchlist/import', { method: 'POST', body: { text: 'lunarae' } });
check(
  'a no-op import adds nothing and keeps the earlier undo action',
  res.status === 200 &&
    res.data.added.length === 0 &&
    res.data.skipped.includes('lunarae') &&
    res.data.undo?.label === 'Added Luna Rae to favorites',
  JSON.stringify({ added: res.data.added, skipped: res.data.skipped, undo: res.data.undo }),
);
res = await other.call('/undo', { method: 'POST' });
const undoTarget = res.data.streamers?.find((streamer) => streamer.login === 'lunarae');
check(
  'undo after a no-op import restores the earlier change',
  res.status === 200 &&
    res.data.undoneLabel === 'Added Luna Rae to favorites' &&
    undoTarget?.favorite === false &&
    res.data.hangout?.login === 'lunarae' &&
    res.data.undo?.label === 'Watched Luna Rae',
  JSON.stringify({ label: res.data.undoneLabel, hangout: res.data.hangout, undo: res.data.undo }),
);
res = await other.call('/watchlist');
check(
  'undo keeps the earlier step ready after one use',
  res.status === 200 && res.data.undo?.label === 'Watched Luna Rae',
  JSON.stringify(res.data.undo),
);

res = await other.call('/hangout/end', { method: 'POST' });
check(
  'end hangout returns its undo label',
  res.status === 200 && res.data.hangout === null && res.data.undo?.label === 'Ended hangout',
  JSON.stringify(res.data.undo),
);
res = await other.call('/undo', { method: 'POST' });
check(
  'undo end hangout brings the timer back',
  res.status === 200 &&
    res.data.undoneLabel === 'Ended hangout' &&
    res.data.hangout?.login === 'lunarae' &&
    res.data.undo?.label === 'Watched Luna Rae',
  JSON.stringify({ label: res.data.undoneLabel, hangout: res.data.hangout }),
);
res = await other.call('/watchlist/lunarae', { method: 'DELETE' });
check(
  'removing the active streamer clears the hangout',
  res.status === 200 &&
    res.data.hangout === null &&
    res.data.streamers.length === 0 &&
    res.data.undo?.label === 'Removed Luna Rae',
  JSON.stringify(res.data.undo),
);
res = await other.call('/undo', { method: 'POST' });
const restoredTarget = res.data.streamers?.find((streamer) => streamer.login === 'lunarae');
check(
  'undo remove restores the streamer and hangout',
  res.status === 200 &&
    res.data.undoneLabel === 'Removed Luna Rae' &&
    res.data.streamers.length === 1 &&
    res.data.hangout?.login === 'lunarae' &&
    restoredTarget?.favorite === false &&
    res.data.undo?.label === 'Watched Luna Rae',
  JSON.stringify({ label: res.data.undoneLabel, hangout: res.data.hangout }),
);

res = await other.call('/auth/logout', { method: 'POST' });
check('logout succeeds', res.status === 200);
res = await other.call('/watchlist');
check('logout clears access', res.status === 401);

// Account recovery with a one-time code.
const codeClient = makeClient();
res = await codeClient.call('/auth/login', { method: 'POST', body: { username: 'tester_two', password: 'a-good-password' } });
check('account can sign in before recovery', res.status === 200);
res = await codeClient.call('/auth/recovery/regenerate', { method: 'POST' });
const recoveryCode = res.data.code || '';
check(
  'a recovery code can be created once for an account',
  res.status === 200 &&
    /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/.test(recoveryCode) &&
    res.data.user.hasRecoveryCode === true &&
    !('recoveryCodeHash' in res.data.user),
  JSON.stringify({ status: res.status, code: recoveryCode, user: res.data.user }),
);
const recovering = makeClient();
res = await recovering.call('/auth/recovery', {
  method: 'POST',
  body: { username: 'tester_two', code: 'AAAA-AAAA-AAAA', newPassword: 'a-new-password-1' },
});
check('a wrong recovery code is rejected', res.status === 401);
res = await recovering.call('/auth/recovery', {
  method: 'POST',
  body: { username: 'tester_two', code: recoveryCode.toLowerCase(), newPassword: 'a-new-password-1' },
});
check('a recovery code resets the password and signs in', res.status === 200 && res.data.user.username === 'tester_two' && res.data.user.hasRecoveryCode === false, JSON.stringify(res.data));
res = await codeClient.call('/watchlist');
check('recovery signs out old sessions', res.status === 401);
res = await recovering.call('/watchlist');
check('the recovered session reaches the watchlist', res.status === 200 && res.data.streamers.length === 1);
res = await recovering.call('/auth/recovery', {
  method: 'POST',
  body: { username: 'tester_two', code: recoveryCode, newPassword: 'another-password-2' },
});
check('a recovery code cannot be used twice', res.status === 401);
res = await makeClient().call('/auth/login', { method: 'POST', body: { username: 'tester_two', password: 'a-good-password' } });
check('the old password stops working after recovery', res.status === 401);
res = await makeClient().call('/auth/login', { method: 'POST', body: { username: 'tester_two', password: 'a-new-password-1' } });
check('the new password works after recovery', res.status === 200 && res.data.user.username === 'tester_two');

const bad = makeClient();
res = await bad.call('/auth/login', { method: 'POST', body: { username: 'nobody_here', password: 'wrong-password' } });
check('bad credentials are rejected', res.status === 401);
res = await bad.call('/watchlist');
check('signed-out watchlist is rejected', res.status === 401);
res = await bad.call('/auth/register', { method: 'POST', body: { username: 'x', displayName: '', password: 'short' } });
check('invalid registration is rejected', res.status === 400);

// Stream streaks: a live stream that ends without Watch resets the friend's streak.
res = await demo.call('/watchlist');
check(
  'watched live streams stay counted while the stream is live',
  res.data.streamers.find((streamer) => streamer.login === 'pixelpilot')?.streamStreak === 4 &&
    res.data.streamers.find((streamer) => streamer.login === 'lunarae')?.streamStreak === 3,
  JSON.stringify(res.data.streamers.filter((streamer) => streamer.streamStreak > 0).map((streamer) => [streamer.login, streamer.streamStreak])),
);
for (let step = 0; step < 16; step += 1) {
  res = await demo.call('/demo/toggle-live', { method: 'POST' });
  if (!res.data.toggled) break;
}
check(
  'a live stream that ends without Watch resets the streak and keeps the best',
  res.status === 200 &&
    res.data.streamers.every((streamer) => !streamer.isLive) &&
    res.data.streamers.find((streamer) => streamer.login === 'kettlenerd')?.streamStreak === 0 &&
    res.data.streamers.find((streamer) => streamer.login === 'kettlenerd')?.streamStreakBest === 4,
  JSON.stringify(res.data.streamers.find((streamer) => streamer.login === 'kettlenerd')),
);
res = await demo.call('/watchlist');
check(
  'watched live streams stay counted after they end',
  res.data.streamers.find((streamer) => streamer.login === 'pixelpilot')?.streamStreak === 4 &&
    res.data.streamers.find((streamer) => streamer.login === 'pixelpilot')?.streamStreakBest === 5 &&
    res.data.streamers.find((streamer) => streamer.login === 'lunarae')?.streamStreak === 3 &&
    res.data.streamers.find((streamer) => streamer.login === 'mossy_mic')?.streamStreak === 0,
  JSON.stringify(res.data.streamers.filter((streamer) => streamer.streamStreak > 0).map((streamer) => [streamer.login, streamer.streamStreak])),
);

// A stream streak can be reset by hand when the streak was lost on Twitch.
res = await demo.call('/watchlist/pixelpilot/streak/reset', { method: 'POST' });
check(
  'a stream streak can be reset by hand while the best run stays',
  res.status === 200 &&
    res.data.streamer.streamStreak === 0 &&
    res.data.streamer.streamStreakBest === 5 &&
    res.data.undo?.label === 'Reset streak for Pixel Pilot',
  JSON.stringify({ streamer: res.data.streamer, undo: res.data.undo }),
);
res = await demo.call('/undo', { method: 'POST' });
const restoredPixel = res.data.streamers?.find((streamer) => streamer.login === 'pixelpilot');
check(
  'undoing a streak reset restores the streak',
  res.status === 200 &&
    res.data.undoneLabel === 'Reset streak for Pixel Pilot' &&
    restoredPixel?.streamStreak === 4 &&
    restoredPixel?.streamStreakBest === 5,
  JSON.stringify({ undone: res.data.undoneLabel, pixelpilot: restoredPixel }),
);
res = await demo.call('/watchlist/pixelpilot/streak/reset', { method: 'POST' });
check('a streak reset can be applied again', res.status === 200 && res.data.streamer.streamStreak === 0);
res = await demo.call('/watchlist');
check(
  'the reset streak stays at 0 with its best run',
  res.data.streamers.find((streamer) => streamer.login === 'pixelpilot')?.streamStreak === 0 &&
    res.data.streamers.find((streamer) => streamer.login === 'pixelpilot')?.streamStreakBest === 5,
  JSON.stringify(res.data.streamers.find((streamer) => streamer.login === 'pixelpilot')),
);
res = await demo.call('/watchlist/nobody/streak/reset', { method: 'POST' });
check('resetting a streak for an unknown streamer returns 404', res.status === 404);

// A streak can be edited by hand to fix counts out of sync with Twitch.
res = await demo.call('/watchlist/pixelpilot/streak', { method: 'PATCH', body: { current: 6, best: 8 } });
check(
  'a stream streak can be edited by hand',
  res.status === 200 &&
    res.data.streamer.streamStreak === 6 &&
    res.data.streamer.streamStreakBest === 8 &&
    res.data.undo?.label === 'Edited streak for Pixel Pilot',
  JSON.stringify({ streamer: res.data.streamer, undo: res.data.undo }),
);
res = await demo.call('/watchlist');
check(
  'an edited streak is saved',
  res.data.streamers.find((streamer) => streamer.login === 'pixelpilot')?.streamStreak === 6 &&
    res.data.streamers.find((streamer) => streamer.login === 'pixelpilot')?.streamStreakBest === 8,
  JSON.stringify(res.data.streamers.find((streamer) => streamer.login === 'pixelpilot')),
);
res = await demo.call('/undo', { method: 'POST' });
const afterEditUndo = res.data.streamers?.find((streamer) => streamer.login === 'pixelpilot');
check(
  'undoing a streak edit restores the earlier counts',
  res.status === 200 &&
    res.data.undoneLabel === 'Edited streak for Pixel Pilot' &&
    afterEditUndo?.streamStreak === 0 &&
    afterEditUndo?.streamStreakBest === 5,
  JSON.stringify({ undone: res.data.undoneLabel, pixelpilot: afterEditUndo }),
);
for (const [label, body] of [
  ['best below current', { current: 7, best: 4 }],
  ['a negative count', { current: -1, best: 2 }],
  ['a decimal count', { current: 1.5, best: 2 }],
]) {
  res = await demo.call('/watchlist/pixelpilot/streak', { method: 'PATCH', body });
  check(`a streak edit with ${label} is rejected`, res.status === 400);
}
res = await demo.call('/watchlist/nobody/streak', { method: 'PATCH', body: { current: 1, best: 1 } });
check('editing a streak for an unknown streamer returns 404', res.status === 404);

console.log(failures === 0 ? '\nAll API checks passed.' : `\n${failures} API check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
