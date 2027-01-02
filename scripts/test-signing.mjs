// Checks signing configuration, secret validation, and macOS notarization hooks.
// Run: npm run test:signing
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const configPath = path.join(ROOT, 'electron-builder.cjs');
const hookPath = path.join(ROOT, 'scripts', 'notarize-mac.cjs');

const {
  BLANK_SIGNING_ENV_KEYS,
  getNotarizationCredentials,
  validateSigningSecrets,
} = require('./signing-config.cjs');
const { afterSign, afterAllArtifactBuild, isTransientNotarizationError } = require('./notarize-mac.cjs');

let passed = 0;
const failures = [];
function check(name, fn) {
  try {
    const result = fn();
    if (result && typeof result.then === 'function') {
      return result.then(
        () => {
          passed += 1;
          console.log(`PASS ${name}`);
        },
        (error) => {
          failures.push(name);
          console.log(`FAIL ${name} — ${error.message}`);
        },
      );
    }
    passed += 1;
    console.log(`PASS ${name}`);
  } catch (error) {
    failures.push(name);
    console.log(`FAIL ${name} — ${error.message}`);
  }
  return undefined;
}

const savedEnv = new Map();
for (const key of BLANK_SIGNING_ENV_KEYS) {
  savedEnv.set(key, process.env[key]);
}

function clearSigningEnv() {
  for (const key of BLANK_SIGNING_ENV_KEYS) delete process.env[key];
}

function loadConfig(values = {}) {
  clearSigningEnv();
  for (const [key, value] of Object.entries(values)) process.env[key] = value;
  delete require.cache[configPath];
  return require(configPath);
}

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hanging-out-signing-test-'));
const fakeDmg = path.join(tempDir, 'Hanging Out-1.0.0-universal.dmg');
const fakeApp = path.join(tempDir, 'mac', 'Hanging Out.app');
fs.writeFileSync(fakeDmg, 'fake dmg');
fs.mkdirSync(fakeApp, { recursive: true });
const completeAppleEnv = {
  APPLE_ID: 'developer@example.com',
  APPLE_APP_SPECIFIC_PASSWORD: 'app-specific-password',
  APPLE_TEAM_ID: 'TEAM123456',
};
const fakeAppContext = {
  electronPlatformName: 'darwin',
  appOutDir: path.dirname(fakeApp),
  packager: { appInfo: { productFilename: 'Hanging Out' } },
};

try {
  await check('unsigned config stays ad-hoc without signing credentials', () => {
    const config = loadConfig();
    assert.equal(config.win.forceCodeSigning, false);
    assert.equal(config.win.signtoolOptions, undefined);
    assert.equal(config.mac.identity, '-');
    assert.equal(config.mac.hardenedRuntime, false);
    assert.equal(config.mac.notarize, false);
    assert.equal(config.afterSign, undefined);
    assert.equal(config.afterAllArtifactBuild, undefined);
    assert.notEqual(config.dmg.writeUpdateInfo, false);
  });

  await check('blank signing variables are removed and treated as unset', () => {
    const config = loadConfig({ CSC_LINK: '   ', APPLE_ID: '', APPLE_TEAM_ID: '\t' });
    assert.equal(process.env.CSC_LINK, undefined);
    assert.equal(process.env.APPLE_ID, undefined);
    assert.equal(process.env.APPLE_TEAM_ID, undefined);
    assert.equal(config.win.forceCodeSigning, false);
    assert.equal(config.mac.identity, '-');
  });

  await check('Windows signing credentials enable required SHA-256 timestamped signing', () => {
    const config = loadConfig({
      WIN_CSC_LINK: 'base64-pfx-or-path',
      WIN_CSC_KEY_PASSWORD: 'certificate-password',
    });
    assert.equal(config.win.forceCodeSigning, true);
    assert.deepEqual(config.win.signtoolOptions.signingHashAlgorithms, ['sha256']);
    assert.equal(
      config.win.signtoolOptions.rfc3161TimeStampServer,
      'http://timestamp.digicert.com',
    );
    assert.equal(config.afterSign, undefined);
    assert.equal(config.afterAllArtifactBuild, undefined);
  });

  await check('macOS signing and Apple ID notarization enable the notarization hooks', () => {
    const config = loadConfig({
      CSC_LINK: 'certificate',
      CSC_KEY_PASSWORD: 'certificate-password',
      ...completeAppleEnv,
    });
    assert.equal(config.mac.forceCodeSigning, true);
    assert.equal(config.mac.hardenedRuntime, true);
    assert.equal(config.mac.identity, undefined);
    assert.equal(config.mac.notarize, false);
    assert.equal(config.afterSign, hookPath);
    assert.equal(config.afterAllArtifactBuild, hookPath);
    assert.equal(fs.existsSync(config.afterSign), true);
    assert.equal(config.dmg.writeUpdateInfo, false);
  });

  await check('App Store Connect API key notarization enables the notarization hooks', () => {
    const config = loadConfig({
      CSC_LINK: 'certificate',
      CSC_KEY_PASSWORD: 'certificate-password',
      APPLE_API_KEY: '/tmp/AuthKey.p8',
      APPLE_API_KEY_ID: 'KEYID12345',
      APPLE_API_ISSUER: 'issuer-uuid',
    });
    assert.equal(config.mac.notarize, false);
    assert.equal(config.mac.forceCodeSigning, true);
    assert.equal(config.afterSign, hookPath);
    assert.equal(config.afterAllArtifactBuild, hookPath);
  });

  await check('signed macOS config without notarization credentials is not notarized', () => {
    const config = loadConfig({
      CSC_LINK: 'certificate',
      CSC_KEY_PASSWORD: 'certificate-password',
    });
    assert.equal(config.mac.forceCodeSigning, true);
    assert.equal(config.mac.hardenedRuntime, true);
    assert.equal(config.mac.notarize, false);
    assert.equal(config.afterSign, undefined);
    assert.equal(config.afterAllArtifactBuild, undefined);
  });

  await check('partial Apple notarization credentials fail configuration', () => {
    assert.throws(
      () => loadConfig({ APPLE_ID: 'developer@example.com' }),
      /Incomplete macOS notarization credentials/,
    );
    assert.throws(
      () =>
        loadConfig({
          CSC_LINK: 'certificate',
          CSC_KEY_PASSWORD: 'password',
          APPLE_API_KEY: '/tmp/AuthKey.p8',
        }),
      /Incomplete macOS notarization credentials/,
    );
  });

  await check('keychain profile credentials are supported', () => {
    const credentials = getNotarizationCredentials({
      APPLE_KEYCHAIN_PROFILE: 'hanging-out-notary',
      APPLE_KEYCHAIN: '/tmp/notary.keychain-db',
    });
    assert.deepEqual(credentials, {
      method: 'keychain',
      keychainProfile: 'hanging-out-notary',
      keychain: '/tmp/notary.keychain-db',
    });
    assert.throws(
      () => getNotarizationCredentials({ APPLE_KEYCHAIN: '/tmp/notary.keychain-db' }),
      /APPLE_KEYCHAIN_PROFILE is missing/,
    );
  });

  await check('CI secret checks accept complete sets and reject partial sets', () => {
    assert.deepEqual(validateSigningSecrets('windows', {}), {
      enabled: false,
      signed: false,
      notarized: false,
    });
    assert.throws(() => validateSigningSecrets('windows', {}, { requireSigning: true }), /WINDOWS_CSC_LINK/);
    assert.throws(
      () => validateSigningSecrets('windows', { WINDOWS_CSC_LINK: 'link' }),
      /Incomplete Windows signing secrets/,
    );
    assert.equal(
      validateSigningSecrets('windows', {
        WINDOWS_CSC_LINK: 'link',
        WINDOWS_CSC_KEY_PASSWORD: 'password',
      }).signed,
      true,
    );
    assert.deepEqual(validateSigningSecrets('macos', {}), {
      enabled: false,
      signed: false,
      notarized: false,
    });
    assert.throws(() => validateSigningSecrets('macos', {}, { requireSigning: true }), /macOS release builds/);
    assert.throws(
      () =>
        validateSigningSecrets('macos', {
          MAC_CSC_LINK: 'link',
          MAC_CSC_KEY_PASSWORD: 'password',
        }),
      /Incomplete macOS notarization secrets/,
    );
    assert.equal(
      validateSigningSecrets('macos', {
        MAC_CSC_LINK: 'link',
        MAC_CSC_KEY_PASSWORD: 'password',
        ...completeAppleEnv,
      }).notarized,
      true,
    );
  });

  await check('app notarization retries transient errors, verifies the staple, and skips other platforms', async () => {
    const calls = [];
    const verified = [];
    let attempts = 0;
    await afterSign(fakeAppContext, {
      env: completeAppleEnv,
      verify: async (file) => verified.push(file),
      log: () => {},
      retryOptions: { sleep: async () => {}, onRetry: () => {} },
      notarize: async (options) => {
        attempts += 1;
        calls.push(options);
        if (attempts === 1) throw new Error('notarytool timed out');
      },
    });
    assert.equal(attempts, 2);
    assert.equal(calls[0].appPath, fakeApp);
    assert.equal(calls[0].tool, 'notarytool');
    assert.equal(calls[0].appleId, completeAppleEnv.APPLE_ID);
    assert.equal(calls[0].appleIdPassword, completeAppleEnv.APPLE_APP_SPECIFIC_PASSWORD);
    assert.equal(calls[0].teamId, completeAppleEnv.APPLE_TEAM_ID);
    assert.equal('method' in calls[0], false);
    assert.deepEqual(verified, [fakeApp]);

    let skipped = 0;
    await afterSign(
      { electronPlatformName: 'win32', appOutDir: tempDir },
      {
        env: completeAppleEnv,
        verify: async () => {},
        log: () => {},
        notarize: async () => {
          skipped += 1;
        },
      },
    );
    assert.equal(skipped, 0);
  });

  await check('DMG notarization submits the disk image and verifies its staple', async () => {
    const calls = [];
    const verified = [];
    const result = await afterAllArtifactBuild(
      { artifactPaths: [fakeDmg, fakeDmg.replace(/\.dmg$/, '.dmg.blockmap')] },
      {
        env: completeAppleEnv,
        notarize: async (options) => calls.push(options),
        verify: async (file) => verified.push(file),
        log: () => {},
        retryOptions: { sleep: async () => {}, onRetry: () => {} },
      },
    );
    assert.deepEqual(result, []);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].appPath, fakeDmg);
    assert.equal(calls[0].tool, 'notarytool');
    assert.equal(calls[0].appleId, completeAppleEnv.APPLE_ID);
    assert.deepEqual(verified, [fakeDmg]);
  });

  await check('DMG notarization skips non-macOS artifacts and missing credentials', async () => {
    let calls = 0;
    const notarize = async () => {
      calls += 1;
    };
    await afterAllArtifactBuild(
      { artifactPaths: ['C:/release/HangingOut-Setup-1.0.0-x64.exe'] },
      { env: completeAppleEnv, notarize },
    );
    await afterAllArtifactBuild(
      { artifactPaths: [fakeDmg] },
      { env: {}, notarize, log: () => {}, warn: () => {} },
    );
    assert.equal(calls, 0);
  });

  await check('DMG notarization retries transient errors but not signature errors', async () => {
    assert.equal(isTransientNotarizationError(new Error('notarytool timed out')), true);
    assert.equal(
      isTransientNotarizationError(new Error('The binary is not signed with a valid Developer ID certificate')),
      false,
    );
    let transientCalls = 0;
    await afterAllArtifactBuild(
      { artifactPaths: [fakeDmg] },
      {
        env: completeAppleEnv,
        notarize: async () => {
          transientCalls += 1;
          if (transientCalls === 1) throw new Error('notarytool request timed out');
        },
        verify: async () => {},
        log: () => {},
        retryOptions: { sleep: async () => {}, onRetry: () => {} },
      },
    );
    assert.equal(transientCalls, 2);

    let fatalCalls = 0;
    await assert.rejects(
      () =>
        afterAllArtifactBuild(
          { artifactPaths: [fakeDmg] },
          {
            env: completeAppleEnv,
            notarize: async () => {
              fatalCalls += 1;
              throw new Error('The binary is not signed with a valid Developer ID certificate');
            },
            verify: async () => {},
            log: () => {},
            retryOptions: { sleep: async () => {}, onRetry: () => {} },
          },
        ),
      /not signed with a valid Developer ID certificate/,
    );
    assert.equal(fatalCalls, 1);
  });
} finally {
  clearSigningEnv();
  for (const [key, value] of savedEnv) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  delete require.cache[configPath];
  fs.rmSync(tempDir, { recursive: true, force: true });
}

console.log(
  failures.length === 0
    ? `\nAll ${passed} signing checks passed.`
    : `\n${failures.length} check(s) failed, ${passed} passed.`,
);
process.exit(failures.length === 0 ? 0 : 1);
