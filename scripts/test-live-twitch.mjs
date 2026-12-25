// Live Twitch API checks with real credentials. These calls only read public data.
// Run: npm run test:live-twitch
//
// Uses TWITCH_CLIENT_ID and TWITCH_CLIENT_SECRET from the environment. When they
// are missing, it tries .env.local and .env. Without credentials it prints SKIP
// and exits 0 so CI can run it safely when repository secrets are not set.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function loadEnvFile(file) {
  if (typeof process.loadEnvFile !== 'function') return;
  try {
    process.loadEnvFile(file);
  } catch {
    // Ignore an unreadable env file; the key check below handles missing values.
  }
}

function keysConfigured() {
  return Boolean((process.env.TWITCH_CLIENT_ID || '').trim() && (process.env.TWITCH_CLIENT_SECRET || '').trim());
}

if (!keysConfigured()) {
  for (const name of ['.env.local', '.env']) {
    const file = path.join(ROOT, name);
    if (fs.existsSync(file)) loadEnvFile(file);
    if (keysConfigured()) break;
  }
}

if (!keysConfigured()) {
  console.log('SKIP live Twitch checks: TWITCH_CLIENT_ID and TWITCH_CLIENT_SECRET are not set.');
  process.exit(0);
}

const {
  buildAuthorizeUrl,
  fetchAverageSeconds,
  fetchLiveStreams,
  fetchUsersByLogins,
  twitchConfigured,
} = await import('../server/twitch.mjs');

const clientId = (process.env.TWITCH_CLIENT_ID || '').trim();
const clientSecret = (process.env.TWITCH_CLIENT_SECRET || '').trim();
const redirectUri = 'http://localhost:43117/api/twitch/import/callback';
let passed = 0;
const failures = [];

function safeText(value) {
  return String(value ?? '')
    .replaceAll(clientSecret, '[redacted]')
    .replaceAll(clientId, '[client-id]')
    .slice(0, 300);
}

function check(name, condition, detail = '') {
  if (condition) {
    passed += 1;
    console.log(`PASS ${name}`);
  } else {
    failures.push(name);
    console.log(`FAIL ${name}${detail ? ` — ${safeText(detail)}` : ''}`);
  }
}

try {
  check('live Twitch credentials are active', twitchConfigured());

  const authorize = new URL(buildAuthorizeUrl({ redirectUri, state: 'live-check-state' }));
  check(
    'the authorize URL uses Twitch OAuth with the follow scope and local callback',
    authorize.origin === 'https://id.twitch.tv' &&
      authorize.pathname === '/oauth2/authorize' &&
      authorize.searchParams.get('client_id') === clientId &&
      authorize.searchParams.get('redirect_uri') === redirectUri &&
      authorize.searchParams.get('response_type') === 'code' &&
      authorize.searchParams.get('scope') === 'user:read:follows' &&
      authorize.searchParams.get('state') === 'live-check-state',
    authorize.toString(),
  );

  const users = await fetchUsersByLogins(['twitch', 'monstercat']);
  const official = users.get('twitch') || null;
  check(
    'Twitch returns the official channel profile',
    Boolean(official?.id) &&
      official.login === 'twitch' &&
      typeof official.display_name === 'string' &&
      official.display_name.length > 0,
    JSON.stringify(official ? { id: official.id, login: official.login } : null),
  );
  check(
    'Twitch returns profile data for the requested logins',
    users.size >= 1 &&
      [...users.values()].every(
        (user) => typeof user.id === 'string' && user.id && typeof user.login === 'string' && user.login,
      ),
    `found ${users.size} profiles`,
  );

  const streams = await fetchLiveStreams(['twitch', 'monstercat']);
  check(
    'Twitch live-stream lookup returns valid data',
    streams instanceof Map &&
      [...streams.values()].every(
        (stream) =>
          typeof stream.user_login === 'string' &&
          stream.user_login &&
          typeof stream.started_at === 'string' &&
          Number.isFinite(Date.parse(stream.started_at)),
      ),
    `found ${streams.size} live channels`,
  );

  if (official) {
    const average = await fetchAverageSeconds(official.id);
    check(
      'Twitch archive lookup returns valid average and usual-start data',
      Boolean(average) &&
        Number.isInteger(average.avgSeconds) &&
        average.avgSeconds >= 0 &&
        Number.isInteger(average.samples) &&
        average.samples >= 0 &&
        (average.avgStartMinute === null ||
          (Number.isInteger(average.avgStartMinute) && average.avgStartMinute >= 0 && average.avgStartMinute < 1440)) &&
        Number.isInteger(average.startSamples) &&
        average.startSamples >= 0,
      JSON.stringify(average),
    );
  } else {
    check('Twitch archive lookup returns valid average and usual-start data', false, 'profile lookup returned no channel');
  }
} catch (error) {
  const message = error?.message || String(error);
  const hint = /invalid client secret/i.test(message)
    ? ' Check TWITCH_CLIENT_ID and TWITCH_CLIENT_SECRET in .env.local or the project secrets.'
    : '';
  check('live Twitch API requests complete without errors', false, `${message}${hint}`);
}

console.log(failures.length === 0 ? `\nAll ${passed} live Twitch checks passed.` : `\n${failures.length} live Twitch check(s) failed, ${passed} passed.`);
process.exit(failures.length === 0 ? 0 : 1);
