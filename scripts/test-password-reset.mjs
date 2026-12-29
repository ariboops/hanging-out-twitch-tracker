// End-to-end email password reset test with a fake email API.
// Run: npm run test:password-reset
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

process.env.HANGING_OUT_DISABLE_EVENTSUB = '1';
delete process.env.TWITCH_CLIENT_ID;
delete process.env.TWITCH_CLIENT_SECRET;
delete process.env.PUBLIC_URL;
process.env.UPDATE_FEED_URL = 'https://updates.example.test/latest.json';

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

// ---------- Fake email API ----------
const emails = [];
let failEmail = false;
const mailServer = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (chunk) => {
    raw += chunk;
  });
  req.on('end', () => {
    if (failEmail) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ message: 'provider down for test' }));
      return;
    }
    let body = {};
    try {
      body = JSON.parse(raw);
    } catch {
      body = {};
    }
    emails.push({ auth: req.headers.authorization || '', body, path: req.url });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ id: `test-${emails.length}` }));
  });
});
await new Promise((resolve) => mailServer.listen(0, '127.0.0.1', resolve));
const mailPort = mailServer.address().port;

process.env.RESEND_API_KEY = 're_test_key';
process.env.EMAIL_FROM = 'Hanging Out <no-reply@example.test>';
process.env.EMAIL_API_URL = `http://127.0.0.1:${mailPort}/emails`;

const { startServer } = await import('../server/app.mjs');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ho-password-reset-test-'));
const server = await startServer({ port: 0, host: '127.0.0.1', dataDir });
const base = server.url;

function makeClient(root = base) {
  let cookie = '';
  return {
    get cookie() {
      return cookie;
    },
    async call(route, { method = 'GET', body } = {}) {
      const response = await fetch(`${root}/api${route}`, {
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
      return { status: response.status, data };
    },
  };
}

function tokenFrom(mail) {
  const match = String(mail?.body?.text || '').match(/\?reset=([a-f0-9]{64})/);
  return match ? match[1] : '';
}

/** Send a reset request with a forged Host header, bypassing fetch's Host handling. */
function requestAsHost(host, body) {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(body);
    const request = http.request(
      {
        hostname: '127.0.0.1',
        port: Number(new URL(base).port),
        path: '/api/auth/password-reset/request',
        method: 'POST',
        headers: {
          Host: host,
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
        },
      },
      (response) => {
        let raw = '';
        response.on('data', (chunk) => {
          raw += chunk;
        });
        response.on('end', () => resolve({ status: response.statusCode, data: JSON.parse(raw || '{}') }));
      },
    );
    request.on('error', reject);
    request.end(payload);
  });
}

const alice = makeClient();
const bob = makeClient();
const carol = makeClient();

try {
  // ---------- Meta and registration ----------
  let res = await makeClient().call('/meta');
  check('meta reports email reset is available', res.status === 200 && res.data.emailResetAvailable === true, JSON.stringify(res.data));

  res = await alice.call('/auth/register', {
    method: 'POST',
    body: { username: 'alice', displayName: 'Alice', email: '  Alice@Example.COM ', password: 'a-good-password' },
  });
  check(
    'register saves a normalized email and hides password fields',
    res.status === 201 &&
      res.data.user.email === 'alice@example.com' &&
      !('passwordHash' in res.data.user) &&
      !('recoveryCodeHash' in res.data.user),
    JSON.stringify(res.data),
  );

  res = await makeClient().call('/auth/register', {
    method: 'POST',
    body: { username: 'bad_mail', displayName: 'Bad Mail', email: 'not-an-email', password: 'a-good-password' },
  });
  check('register rejects an invalid email', res.status === 400, JSON.stringify(res.data));

  res = await makeClient().call('/auth/register', {
    method: 'POST',
    body: { username: 'number_mail', displayName: 'Number Mail', email: 123, password: 'a-good-password' },
  });
  check('register rejects a non-text email', res.status === 400, JSON.stringify(res.data));

  res = await bob.call('/auth/register', {
    method: 'POST',
    body: { username: 'bob', displayName: 'Bob', email: 'ALICE@example.com', password: 'a-good-password' },
  });
  check('register rejects an email already used by another account', res.status === 409, JSON.stringify(res.data));

  res = await bob.call('/auth/register', {
    method: 'POST',
    body: { username: 'bob', displayName: 'Bob', email: 'bob@example.com', password: 'a-good-password' },
  });
  check('second account registers with its own email', res.status === 201 && res.data.user.email === 'bob@example.com');

  res = await carol.call('/auth/register', {
    method: 'POST',
    body: { username: 'carol', displayName: 'Carol', password: 'a-good-password' },
  });
  check('register without an email still works', res.status === 201 && res.data.user.email === null, JSON.stringify(res.data));

  // ---------- PATCH email ----------
  res = await bob.call('/me', { method: 'PATCH', body: { email: 'nope' } });
  check('profile update rejects an invalid email', res.status === 400);
  res = await bob.call('/me', { method: 'PATCH', body: { email: 123 } });
  check(
    'profile update rejects a non-text email and keeps the saved address',
    res.status === 400 && server.store.data.users.find((entry) => entry.username === 'bob').email === 'bob@example.com',
    JSON.stringify(res.data),
  );
  res = await bob.call('/me', { method: 'PATCH', body: { email: 'alice@example.com' } });
  check('profile update rejects another account email', res.status === 409);
  res = await carol.call('/me', { method: 'PATCH', body: { email: 'alice@example.com' } });
  check('profile update rejects duplicate email for accounts without one', res.status === 409);

  // ---------- Reset request: generic answers, no leaks ----------
  res = await makeClient().call('/auth/password-reset/request', { method: 'POST', body: { identifier: 'carol' } });
  check(
    'reset request for an account without email returns the generic message',
    res.status === 200 && /reset link is on its way/.test(res.data.message || '') && emails.length === 0,
    JSON.stringify(res.data),
  );
  res = await makeClient().call('/auth/password-reset/request', { method: 'POST', body: { identifier: 'nobody@example.com' } });
  check(
    'reset request for an unknown account returns the same message and sends no email',
    res.status === 200 && /reset link is on its way/.test(res.data.message || '') && emails.length === 0,
    JSON.stringify(res.data),
  );
  res = await makeClient().call('/auth/password-reset/request', { method: 'POST', body: { identifier: '   ' } });
  check('reset request needs a username or email', res.status === 400);

  // ---------- Reset email contents ----------
  res = await makeClient().call('/auth/password-reset/request', { method: 'POST', body: { identifier: 'alice' } });
  const firstMail = emails[0];
  const firstUrl = String(firstMail?.body?.text || '').match(/https?:\/\/\S+\?reset=[a-f0-9]{64}/)?.[0] || '';
  check(
    'reset request by username sends one email with a link to the app origin',
    res.status === 200 &&
      emails.length === 1 &&
      firstMail.auth === 'Bearer re_test_key' &&
      firstMail.path === '/emails' &&
      firstMail.body.from === 'Hanging Out <no-reply@example.test>' &&
      Array.isArray(firstMail.body.to) &&
      firstMail.body.to[0] === 'alice@example.com' &&
      firstUrl === `${base}/?reset=${tokenFrom(firstMail)}` &&
      tokenFrom(firstMail).length === 64 &&
      /expires in 60 minutes/.test(firstMail.body.text) &&
      firstMail.body.html.includes(firstUrl),
    JSON.stringify({ url: firstUrl, body: firstMail?.body }),
  );
  check('reset email never contains the password', !JSON.stringify(firstMail?.body || {}).includes('a-good-password'));

  // ---------- One active link per user ----------
  res = await makeClient().call('/auth/password-reset/request', { method: 'POST', body: { identifier: 'ALICE@example.com' } });
  check('reset request accepts the email address in any case', res.status === 200 && emails.length === 2 && emails[1].body.to[0] === 'alice@example.com');
  const oldToken = tokenFrom(firstMail);
  const token = tokenFrom(emails[1]);

  res = await makeClient().call('/auth/password-reset/confirm', {
    method: 'POST',
    body: { token: oldToken, newPassword: 'a-new-password' },
  });
  check('a newer reset link replaces the older one', res.status === 400, JSON.stringify(res.data));

  // ---------- Confirm validation ----------
  res = await makeClient().call('/auth/password-reset/confirm', { method: 'POST', body: { token: 'f'.repeat(64), newPassword: 'a-new-password' } });
  check('confirm rejects an unknown token', res.status === 400);
  res = await makeClient().call('/auth/password-reset/confirm', { method: 'POST', body: { token, newPassword: 'short' } });
  check('confirm rejects a short password', res.status === 400 && /at least 8/.test(res.data.error || ''));

  // Alice makes a recovery code first, to check the reset cancels it.
  res = await alice.call('/auth/recovery/regenerate', { method: 'POST' });
  const recoveryCode = res.data.code || '';
  check('alice has a recovery code before the email reset', res.status === 200 && recoveryCode.length > 0);

  // ---------- Confirm success ----------
  const fresh = makeClient();
  res = await fresh.call('/auth/password-reset/confirm', {
    method: 'POST',
    body: { token, newPassword: 'a-new-password' },
  });
  check(
    'confirm sets the new password, signs in, and cancels the recovery code',
    res.status === 200 &&
      res.data.user.username === 'alice' &&
      res.data.user.hasRecoveryCode === false &&
      Boolean(fresh.cookie),
    JSON.stringify(res.data),
  );

  res = await alice.call('/watchlist');
  check('email reset signs out old sessions', res.status === 401);
  res = await makeClient().call('/auth/login', { method: 'POST', body: { username: 'alice', password: 'a-good-password' } });
  check('old password stops working after email reset', res.status === 401);
  res = await makeClient().call('/auth/login', { method: 'POST', body: { username: 'alice', password: 'a-new-password' } });
  check('new password works after email reset', res.status === 200);
  res = await makeClient().call('/auth/password-reset/confirm', { method: 'POST', body: { token, newPassword: 'another-password' } });
  check('reset link cannot be used twice', res.status === 400);
  res = await makeClient().call('/auth/recovery', { method: 'POST', body: { username: 'alice', code: recoveryCode, newPassword: 'another-password' } });
  check('old recovery code cannot be used after email reset', res.status === 401);

  // ---------- Email change invalidates pending links ----------
  res = await fresh.call('/me', { method: 'PATCH', body: { email: 'alice.new@example.com' } });
  check('profile update saves a new email', res.status === 200 && res.data.user.email === 'alice.new@example.com');
  res = await makeClient().call('/auth/password-reset/request', { method: 'POST', body: { identifier: 'alice.new@example.com' } });
  const pendingToken = tokenFrom(emails.at(-1));
  check('reset request finds the account by its new email', res.status === 200 && emails.at(-1)?.body?.to?.[0] === 'alice.new@example.com' && pendingToken.length === 64);
  res = await fresh.call('/me', { method: 'PATCH', body: { email: 'alice.final@example.com' } });
  check('profile update changes the email again', res.status === 200 && res.data.user.email === 'alice.final@example.com');
  res = await makeClient().call('/auth/password-reset/confirm', { method: 'POST', body: { token: pendingToken, newPassword: 'another-password' } });
  check('changing the email cancels links sent to the old address', res.status === 400);
  res = await makeClient().call('/auth/password-reset/request', { method: 'POST', body: { identifier: 'alice.final@example.com' } });
  const expiredToken = tokenFrom(emails.at(-1));
  check('next reset link goes to the newest email', res.status === 200 && emails.at(-1)?.body?.to?.[0] === 'alice.final@example.com' && expiredToken.length === 64);

  // ---------- Failed profile save keeps the pending link ----------
  const aliceAccount = server.store.data.users.find((entry) => entry.username === 'alice');
  const resetCount = () => Object.keys(server.store.data.passwordResets).length;
  const aliceResets = () =>
    Object.values(server.store.data.passwordResets).filter((entry) => entry.userId === aliceAccount.id).length;
  res = await fresh.call('/me', {
    method: 'PATCH',
    body: { email: 'alice.keep@example.com', theme: 'not-a-theme' },
  });
  check(
    'a rejected profile update keeps the email and pending reset link',
    res.status === 400 && aliceAccount.email === 'alice.final@example.com' && aliceResets() === 1,
    JSON.stringify({ status: res.status, resets: aliceResets(), error: res.data?.error }),
  );

  // ---------- Expiry ----------
  for (const entry of Object.values(server.store.data.passwordResets)) entry.expiresAt = Date.now() - 1;
  server.store.save();
  res = await makeClient().call('/auth/password-reset/confirm', { method: 'POST', body: { token: expiredToken, newPassword: 'another-password' } });
  check(
    'an expired reset link is rejected and removed',
    res.status === 400 && aliceResets() === 0,
    JSON.stringify({ status: res.status, resets: aliceResets() }),
  );

  const forged = await requestAsHost('evil.example', { identifier: 'alice' });
  check(
    'reset links reject an untrusted Host header when PUBLIC_URL is not set',
    forged.status === 503 && /PUBLIC_URL/.test(forged.data.error || ''),
    JSON.stringify(forged),
  );

  // ---------- Email provider failure ----------
  failEmail = true;
  res = await makeClient().call('/auth/password-reset/request', { method: 'POST', body: { identifier: 'bob' } });
  check(
    'provider failure returns a clear error without provider details',
    res.status === 502 && /could not send/i.test(res.data.error || '') && !/provider down/.test(JSON.stringify(res.data)),
    JSON.stringify(res.data),
  );
  check('a failed send leaves no reset token behind', resetCount() === 0, JSON.stringify(server.store.data.passwordResets));
  failEmail = false;

  res = await makeClient().call('/auth/password-reset/request', { method: 'POST', body: { identifier: 'bob' } });
  const bobToken = tokenFrom(emails.at(-1));
  check('a user gets a reset link before a later provider failure', res.status === 200 && bobToken.length === 64);
  failEmail = true;
  res = await makeClient().call('/auth/password-reset/request', { method: 'POST', body: { identifier: 'bob' } });
  check(
    'a failed resend keeps the earlier link',
    res.status === 502 && resetCount() === 1,
    JSON.stringify({ status: res.status, resets: resetCount() }),
  );
  res = await makeClient().call('/auth/password-reset/confirm', { method: 'POST', body: { token: bobToken, newPassword: 'bob-new-password' } });
  check('the earlier link still resets the password after a failed resend', res.status === 200, JSON.stringify(res.data));
  failEmail = false;

  // ---------- Rate limit ----------
  let limited = false;
  for (let attempt = 0; attempt < 15 && !limited; attempt += 1) {
    res = await makeClient().call('/auth/password-reset/request', { method: 'POST', body: { identifier: 'nobody-again' } });
    if (res.status === 429) limited = true;
  }
  check('repeated reset requests are rate limited', limited && /Too many reset requests/.test(res.data.error || ''), JSON.stringify(res.data));

  // ---------- Email reset off ----------
  const sentBefore = emails.length;
  await server.close();
  delete process.env.RESEND_API_KEY;
  delete process.env.EMAIL_FROM;
  const offDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ho-password-reset-off-'));
  const offServer = await startServer({ port: 0, host: '127.0.0.1', dataDir: offDir });
  try {
    const offClient = makeClient(offServer.url);
    res = await offClient.call('/meta');
    check('meta reports email reset is off when the email keys are missing', res.status === 200 && res.data.emailResetAvailable === false, JSON.stringify(res.data));
    res = await offClient.call('/auth/register', {
      method: 'POST',
      body: { username: 'dave', displayName: 'Dave', email: 'dave@example.com', password: 'a-good-password' },
    });
    check('accounts can still register with an email while email reset is off', res.status === 201);
    res = await offClient.call('/auth/password-reset/request', { method: 'POST', body: { identifier: 'dave' } });
    check('reset request explains email reset is not set up', res.status === 503 && /not set up/i.test(res.data.error || ''), JSON.stringify(res.data));
    res = await offClient.call('/auth/recovery/regenerate', { method: 'POST' });
    check('recovery codes still work while email reset is off', res.status === 200 && Boolean(res.data.code));
    check('no email was sent while email reset is off', emails.length === sentBefore, `sent=${emails.length}`);
  } finally {
    await offServer.close();
    fs.rmSync(offDir, { recursive: true, force: true });
  }
} finally {
  await server.close().catch(() => {});
  await new Promise((resolve) => mailServer.close(resolve));
  fs.rmSync(dataDir, { recursive: true, force: true });
}

console.log(`\n${failures.length === 0 ? `All ${passed} password reset checks passed.` : `${failures.length} check(s) failed, ${passed} passed.`}`);
if (failures.length > 0) {
  console.log(`Failed: ${failures.join('; ')}`);
  process.exit(1);
}
