// Unit checks for EventSub live updates, usual start times, and update checks.
// Run: npm run test:eventsub
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EVENTSUB_WS_URL, createEventSubClient, subscribeToStreamEvents } from '../server/eventsub.mjs';
import { averageMinuteOfDay } from '../server/twitch.mjs';
import {
  DEFAULT_UPDATE_FEED_URL,
  DEFAULT_UPDATE_REPOSITORY,
  checkForUpdate,
  compareVersions,
  githubReleasesFeedUrl,
  githubRepositoryName,
  parseUpdateFeed,
  readBakedUpdateFeed,
  resolveUpdateFeedUrl,
} from '../server/update.mjs';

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
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---------- Usual start time ----------
check('no start samples gives no usual start time', averageMinuteOfDay([]) === null);
check('invalid start minutes are ignored', averageMinuteOfDay([null, -5, 2000, 'x']) === null);
check('one start time averages to itself', averageMinuteOfDay([19 * 60]) === 19 * 60);
check('start times on both sides of midnight average near midnight', averageMinuteOfDay([1430, 10]) === 0, String(averageMinuteOfDay([1430, 10])));
check('start times in the evening average together', averageMinuteOfDay([900, 910, 920]) === 910, String(averageMinuteOfDay([900, 910, 920])));

// ---------- EventSub WebSocket client ----------
class FakeWebSocket {
  constructor(url) {
    this.url = url;
    this.closed = false;
    FakeWebSocket.instances.push(this);
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    this.onclose?.();
  }
  sendMessage(message) {
    this.onmessage?.({ data: JSON.stringify(message) });
  }
}
FakeWebSocket.instances = [];

const broadcasterIds = ['101', '202'];
const subscribed = [];
const liveChanges = [];
const warnings = [];
const client = createEventSubClient({
  getBroadcasterIds: () => [...broadcasterIds],
  subscribe: async (sessionId, broadcasterId) => {
    if (broadcasterId === 'bad') throw new Error('boom');
    subscribed.push(`${sessionId}:${broadcasterId}`);
  },
  onLiveChange: (event) => liveChanges.push(event),
  WebSocketImpl: FakeWebSocket,
  reconnectDelayMs: 15,
  watchdogMs: 5000,
  log: { warn: (...args) => warnings.push(args.join(' ')) },
});

check('EventSub client is disconnected before start', client.connected === false && FakeWebSocket.instances.length === 0);
client.start();
check('EventSub client connects to the Twitch WebSocket URL', FakeWebSocket.instances.length === 1 && FakeWebSocket.instances[0].url === EVENTSUB_WS_URL);
const firstSocket = FakeWebSocket.instances[0];
firstSocket.onopen?.();
firstSocket.sendMessage({ metadata: { message_type: 'session_welcome' }, payload: { session: { id: 'sess-1' } } });
await wait(20);
check(
  'session_welcome subscribes every watched broadcaster',
  subscribed.join(',') === 'sess-1:101,sess-1:202' && client.connected === true,
  JSON.stringify(subscribed),
);

firstSocket.sendMessage({
  metadata: { message_type: 'notification' },
  payload: { subscription: { type: 'stream.online' }, event: { broadcaster_user_login: 'cozy_one', type: 'stream.online' } },
});
check('stream.online notifications call onLiveChange', liveChanges.length === 1 && liveChanges[0].broadcaster_user_login === 'cozy_one');
firstSocket.sendMessage({
  metadata: { message_type: 'notification' },
  payload: { subscription: { type: 'channel.update' }, event: { broadcaster_user_login: 'cozy_one' } },
});
check('other EventSub notifications are ignored', liveChanges.length === 1);

// New watchlist entries subscribe on refresh without repeating old ones.
broadcasterIds.push('303');
client.refresh();
await wait(20);
check('refresh subscribes only newly watched broadcasters', subscribed.join(',') === 'sess-1:101,sess-1:202,sess-1:303', JSON.stringify(subscribed));

// Revocation frees a channel so the next refresh can subscribe it again.
firstSocket.sendMessage({
  metadata: { message_type: 'revocation' },
  payload: { subscription: { condition: { broadcaster_user_id: '202' } } },
});
client.refresh();
await wait(20);
check('a revoked subscription is created again on refresh', subscribed.filter((entry) => entry === 'sess-1:202').length === 2, JSON.stringify(subscribed));

// Twitch asks for a reconnect: open the new socket at once, then retire the old one after welcome.
firstSocket.sendMessage({
  metadata: { message_type: 'session_reconnect' },
  payload: { session: { reconnect_url: 'wss://reconnect.example.test/ws' } },
});
await wait(5);
const secondSocket = FakeWebSocket.instances.at(-1);
check(
  'session_reconnect opens the reconnect URL right away while the old socket stays open',
  FakeWebSocket.instances.length === 2 &&
    secondSocket !== firstSocket &&
    secondSocket.url === 'wss://reconnect.example.test/ws' &&
    firstSocket.closed === false,
  JSON.stringify({ count: FakeWebSocket.instances.length, url: secondSocket?.url, oldClosed: firstSocket.closed }),
);
secondSocket.onopen?.();
secondSocket.sendMessage({ metadata: { message_type: 'session_welcome' }, payload: { session: { id: 'sess-2' } } });
await wait(20);
check('the old socket closes after the new session welcome', firstSocket.closed === true && client.connected === true);
check(
  'a new session subscribes every watched broadcaster again',
  subscribed.filter((entry) => entry.startsWith('sess-2:')).join(',') === 'sess-2:101,sess-2:202,sess-2:303',
  JSON.stringify(subscribed),
);

// Keepalives keep the watchdog quiet; stop closes the socket and cancels reconnects.
secondSocket.sendMessage({ metadata: { message_type: 'session_keepalive' }, payload: {} });
check('keepalive messages are accepted without warnings', warnings.length === 0, JSON.stringify(warnings));

// A dropped socket reconnects to the normal EventSub URL after the delay.
secondSocket.close();
await wait(40);
const thirdSocket = FakeWebSocket.instances.at(-1);
check(
  'a dropped socket reconnects to the normal EventSub URL',
  FakeWebSocket.instances.length === 3 && thirdSocket !== secondSocket && thirdSocket.url === EVENTSUB_WS_URL,
  thirdSocket?.url,
);
thirdSocket.onopen?.();
thirdSocket.sendMessage({ metadata: { message_type: 'session_welcome' }, payload: { session: { id: 'sess-3' } } });
await wait(20);
check(
  'the reconnected session is connected and subscribed',
  client.connected === true && subscribed.some((entry) => entry.startsWith('sess-3:101')),
  JSON.stringify(subscribed),
);
const instanceCountBeforeStop = FakeWebSocket.instances.length;
client.stop();
await wait(40);
check('stopping closes the socket and does not reconnect', thirdSocket.closed === true && FakeWebSocket.instances.length === instanceCountBeforeStop && client.connected === false);

// Subscribe failures are reported to the caller.
const subscribeCalls = [];
const fakeSubscribeFetch = async (url, init) => {
  subscribeCalls.push({ url, init, body: JSON.parse(init.body) });
  const type = JSON.parse(init.body).type;
  if (type === 'stream.offline') return new Response('{}', { status: 409 });
  return new Response('{}', { status: 202 });
};
process.env.TWITCH_CLIENT_ID = 'eventsub-test-client';
await subscribeToStreamEvents({ token: 'tok-1', sessionId: 'sess-9', broadcasterId: '555', fetchImpl: fakeSubscribeFetch });
check(
  'stream.online and stream.offline subscriptions are created for the channel',
  subscribeCalls.length === 2 &&
    subscribeCalls[0].body.type === 'stream.online' &&
    subscribeCalls[1].body.type === 'stream.offline' &&
    subscribeCalls.every(
      (call) =>
        call.url === 'https://api.twitch.tv/helix/eventsub/subscriptions' &&
        call.init.method === 'POST' &&
        call.init.headers['Client-Id'] === 'eventsub-test-client' &&
        call.init.headers.Authorization === 'Bearer tok-1' &&
        call.body.version === '1' &&
        call.body.condition.broadcaster_user_id === '555' &&
        call.body.transport.method === 'websocket' &&
        call.body.transport.session_id === 'sess-9',
    ),
  JSON.stringify(subscribeCalls.map((call) => [call.body.type, call.body.transport.session_id])),
);
check('an existing subscription (409) is treated as success', subscribeCalls.length === 2);
let subscribeError = '';
try {
  await subscribeToStreamEvents({
    token: 'tok-1',
    sessionId: 'sess-9',
    broadcasterId: '555',
    fetchImpl: async () => new Response('{"message":"bad"}', { status: 400 }),
  });
} catch (error) {
  subscribeError = error.message;
}
check('a failed subscription throws with the Twitch status', /400/.test(subscribeError) && /stream\.online/.test(subscribeError), subscribeError);

// ---------- Update checks ----------
check('version comparison handles numeric parts and leading v', compareVersions('v1.2.10', '1.2.9') === 1 && compareVersions('1.0.0', '1.0.0') === 0 && compareVersions('1.0', '1.0.1') === -1);
check(
  'update feed accepts our own format',
  JSON.stringify(parseUpdateFeed({ version: 'v1.2.0', url: 'https://hangingout.app/download', notes: ' Cozy fixes ' })) ===
    JSON.stringify({ version: '1.2.0', url: 'https://hangingout.app/download', notes: 'Cozy fixes' }),
);
check(
  'update feed accepts a GitHub release',
  JSON.stringify(parseUpdateFeed({ tag_name: 'v1.3.0', html_url: 'https://github.com/example/releases/tag/v1.3.0', body: 'Changes' })) ===
    JSON.stringify({ version: '1.3.0', url: 'https://github.com/example/releases/tag/v1.3.0', notes: 'Changes' }),
);
check('update feed rejects unsafe or missing URLs', parseUpdateFeed({ version: '1.2.0', url: 'javascript:alert(1)' }) === null && parseUpdateFeed({ version: '', url: 'https://x.test' }) === null && parseUpdateFeed(null) === null);

check(
  'GitHub repository names come from owner/repo names and GitHub URLs',
  githubRepositoryName('ariboops/hanging-out-twitch-tracker') === 'ariboops/hanging-out-twitch-tracker' &&
    githubRepositoryName('https://github.com/acme/app.git') === 'acme/app' &&
    githubRepositoryName('git@github.com:acme/app.git') === 'acme/app' &&
    githubRepositoryName('not a repo') === null &&
    githubRepositoryName('') === null,
  JSON.stringify([
    githubRepositoryName('https://github.com/acme/app.git'),
    githubRepositoryName('git@github.com:acme/app.git'),
    githubRepositoryName('not a repo'),
  ]),
);
check(
  'GitHub release feed URLs come from owner/repo names',
  githubReleasesFeedUrl('ariboops/hanging-out-twitch-tracker') ===
    'https://api.github.com/repos/ariboops/hanging-out-twitch-tracker/releases/latest' &&
    githubReleasesFeedUrl('acme/app.git') === 'https://api.github.com/repos/acme/app/releases/latest' &&
    githubReleasesFeedUrl('not a repo') === null &&
    githubReleasesFeedUrl('') === null,
  JSON.stringify([githubReleasesFeedUrl('acme/app.git'), githubReleasesFeedUrl('not a repo')]),
);
check(
  'the default update feed is the project GitHub releases API',
  DEFAULT_UPDATE_REPOSITORY === 'ariboops/hanging-out-twitch-tracker' &&
    DEFAULT_UPDATE_FEED_URL === 'https://api.github.com/repos/ariboops/hanging-out-twitch-tracker/releases/latest' &&
    DEFAULT_UPDATE_FEED_URL === githubReleasesFeedUrl(DEFAULT_UPDATE_REPOSITORY) &&
    resolveUpdateFeedUrl({}) === DEFAULT_UPDATE_FEED_URL,
  JSON.stringify({ defaultFeed: DEFAULT_UPDATE_FEED_URL, resolved: resolveUpdateFeedUrl({}) }),
);
check(
  'UPDATE_FEED_URL overrides the baked and default update feeds',
  resolveUpdateFeedUrl({ envUrl: 'https://updates.example.test/latest.json', bakedUrl: 'https://api.github.com/repos/acme/app/releases/latest' }) === 'https://updates.example.test/latest.json' &&
    resolveUpdateFeedUrl({ bakedUrl: 'https://api.github.com/repos/acme/app/releases/latest' }) === 'https://api.github.com/repos/acme/app/releases/latest' &&
    resolveUpdateFeedUrl({ envUrl: 'javascript:alert(1)', bakedUrl: 'https://api.github.com/repos/acme/app/releases/latest' }) === 'https://api.github.com/repos/acme/app/releases/latest',
  JSON.stringify([
    resolveUpdateFeedUrl({ envUrl: 'https://updates.example.test/latest.json', bakedUrl: 'https://api.github.com/repos/acme/app/releases/latest' }),
    resolveUpdateFeedUrl({ bakedUrl: 'https://api.github.com/repos/acme/app/releases/latest' }),
    resolveUpdateFeedUrl({ envUrl: 'javascript:alert(1)', bakedUrl: 'https://api.github.com/repos/acme/app/releases/latest' }),
  ]),
);

const bakedDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ho-update-feed-test-'));
try {
  const bakedFile = path.join(bakedDir, 'update-default.json');
  fs.writeFileSync(bakedFile, JSON.stringify({ repository: 'acme/app', feedUrl: 'https://api.github.com/repos/acme/app/releases/latest' }));
  check(
    'the baked update feed is read from the build file',
    readBakedUpdateFeed(bakedFile) === 'https://api.github.com/repos/acme/app/releases/latest' &&
      readBakedUpdateFeed(path.join(bakedDir, 'missing.json')) === '',
    JSON.stringify([readBakedUpdateFeed(bakedFile), readBakedUpdateFeed(path.join(bakedDir, 'missing.json'))]),
  );
  fs.writeFileSync(bakedFile, JSON.stringify({ feedUrl: 'javascript:alert(1)' }));
  check('the baked update feed ignores unsafe URLs', readBakedUpdateFeed(bakedFile) === '', readBakedUpdateFeed(bakedFile));
} finally {
  fs.rmSync(bakedDir, { recursive: true, force: true });
}

const feedOk = async () => new Response(JSON.stringify({ version: '1.4.0', url: 'https://hangingout.app/download', notes: 'New things' }), { status: 200 });
let updateResult = await checkForUpdate({ currentVersion: '1.0.0', feedUrl: '', fetchImpl: feedOk });
check('an explicit empty update feed reports not configured', updateResult.configured === false && updateResult.updateAvailable === false && updateResult.currentVersion === '1.0.0', JSON.stringify(updateResult));
const defaultFeedCalls = [];
updateResult = await checkForUpdate({
  currentVersion: '1.0.0',
  fetchImpl: async (url) => {
    defaultFeedCalls.push(String(url));
    return new Response(
      JSON.stringify({
        tag_name: 'v1.4.0',
        html_url: 'https://github.com/ariboops/hanging-out-twitch-tracker/releases/tag/v1.4.0',
        body: 'Changes',
      }),
      { status: 200 },
    );
  },
});
check(
  'a check without a feed URL uses the default GitHub release feed',
  updateResult.configured === true &&
    updateResult.updateAvailable === true &&
    updateResult.latestVersion === '1.4.0' &&
    defaultFeedCalls.length === 1 &&
    defaultFeedCalls[0] === DEFAULT_UPDATE_FEED_URL,
  JSON.stringify({ updateResult, defaultFeedCalls }),
);
// Real GitHub release API reply: url is the API data address, html_url is the release page.
const githubReleaseReply = {
  url: 'https://api.github.com/repos/ariboops/hanging-out-twitch-tracker/releases/499031711',
  assets_url: 'https://api.github.com/repos/ariboops/hanging-out-twitch-tracker/releases/499031711/assets',
  upload_url: 'https://uploads.github.com/repos/ariboops/hanging-out-twitch-tracker/releases/499031711/assets{?name,label}',
  html_url: 'https://github.com/ariboops/hanging-out-twitch-tracker/releases/tag/v1.5.0',
  id: 499031711,
  author: { login: 'github-actions[bot]', type: 'Bot' },
  node_id: 'RE_kwDOBaB7m84fcQ',
  tag_name: 'v1.5.0',
  target_commitish: 'main',
  name: 'v1.5.0',
  draft: false,
  prerelease: false,
  created_at: '2026-12-26T17:03:30Z',
  published_at: '2026-12-27T00:53:56Z',
  assets: [],
  tarball_url: 'https://api.github.com/repos/ariboops/hanging-out-twitch-tracker/tarball/v1.5.0',
  zipball_url: 'https://api.github.com/repos/ariboops/hanging-out-twitch-tracker/zipball/v1.5.0',
  body: '**Full Changelog**: https://github.com/ariboops/hanging-out-twitch-tracker/compare/v1.0.4...v1.5.0',
};
updateResult = await checkForUpdate({
  currentVersion: '1.0.0',
  feedUrl: DEFAULT_UPDATE_FEED_URL,
  fetchImpl: async () => new Response(JSON.stringify(githubReleaseReply), { status: 200 }),
});
check(
  'a GitHub release reply links to the release page, not the API data address',
  updateResult.configured === true &&
    updateResult.updateAvailable === true &&
    updateResult.currentVersion === '1.0.0' &&
    updateResult.latestVersion === '1.5.0' &&
    updateResult.url === githubReleaseReply.html_url &&
    updateResult.url !== githubReleaseReply.url &&
    updateResult.notes === githubReleaseReply.body &&
    parseUpdateFeed(githubReleaseReply)?.url === githubReleaseReply.html_url,
  JSON.stringify(updateResult),
);
updateResult = await checkForUpdate({ currentVersion: '1.0.0', feedUrl: 'https://updates.example.test/latest.json', fetchImpl: feedOk });
check(
  'a newer feed version reports an update with its link and notes',
  updateResult.configured === true &&
    updateResult.updateAvailable === true &&
    updateResult.latestVersion === '1.4.0' &&
    updateResult.url === 'https://hangingout.app/download' &&
    updateResult.notes === 'New things' &&
    updateResult.currentVersion === '1.0.0',
  JSON.stringify(updateResult),
);
updateResult = await checkForUpdate({
  currentVersion: '1.0.0',
  feedUrl: 'https://updates.example.test/latest.json',
  fetchImpl: async () =>
    new Response(JSON.stringify({ version: '1.0.1', url: 'https://hangingout.app/download', notes: 'Profile pictures and fixes' }), { status: 200 }),
});
check(
  'a 1.0.0 install sees 1.0.1 as an available update',
  updateResult.configured === true &&
    updateResult.updateAvailable === true &&
    updateResult.currentVersion === '1.0.0' &&
    updateResult.latestVersion === '1.0.1',
  JSON.stringify(updateResult),
);
updateResult = await checkForUpdate({ currentVersion: '1.4.0', feedUrl: 'https://updates.example.test/latest.json', fetchImpl: feedOk });
check('the same version reports no update', updateResult.configured === true && updateResult.updateAvailable === false && updateResult.latestVersion === '1.4.0', JSON.stringify(updateResult));
updateResult = await checkForUpdate({ currentVersion: '2.0.0', feedUrl: 'https://updates.example.test/latest.json', fetchImpl: feedOk });
check('a newer installed version reports no update', updateResult.updateAvailable === false);
updateResult = await checkForUpdate({ currentVersion: '1.0.0', feedUrl: 'https://updates.example.test/latest.json', fetchImpl: async () => new Response('no', { status: 500 }) });
check('a failed update request reports an error without throwing', updateResult.configured === true && updateResult.updateAvailable === false && /Could not check/.test(updateResult.error || ''), JSON.stringify(updateResult));
updateResult = await checkForUpdate({ currentVersion: '1.0.0', feedUrl: 'https://updates.example.test/latest.json', fetchImpl: async () => { throw new Error('offline'); } });
check('a network error reports an error without throwing', updateResult.configured === true && /Could not check/.test(updateResult.error || ''), JSON.stringify(updateResult));

if (failures.length > 0) {
  console.log(`\n${failures.length} EventSub check(s) failed.`);
  process.exit(1);
}
console.log(`All ${passed} EventSub checks passed.`);
process.exit(0);
