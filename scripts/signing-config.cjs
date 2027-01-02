'use strict';

// Signing and notarization environment helpers shared by electron-builder.cjs,
// the notarization hook, and the CI secret checks.

const BLANK_SIGNING_ENV_KEYS = [
  'CSC_LINK',
  'CSC_KEY_PASSWORD',
  'CSC_NAME',
  'CSC_KEYCHAIN',
  'CSC_IDENTITY_AUTO_DISCOVERY',
  'WIN_CSC_LINK',
  'WIN_CSC_KEY_PASSWORD',
  'APPLE_ID',
  'APPLE_APP_SPECIFIC_PASSWORD',
  'APPLE_TEAM_ID',
  'APPLE_API_KEY',
  'APPLE_API_KEY_ID',
  'APPLE_API_ISSUER',
  'APPLE_KEYCHAIN',
  'APPLE_KEYCHAIN_PROFILE',
];

function isPresent(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function valueOf(env, name) {
  const value = env[name];
  return typeof value === 'string' ? value.trim() : '';
}

// GitHub Actions sets optional secrets to empty strings when they are missing.
// electron-builder treats an empty CSC_LINK as a certificate path and fails, so
// remove blank signing values before the configuration is read.
function clearBlankSigningEnv(env = process.env) {
  for (const name of BLANK_SIGNING_ENV_KEYS) {
    if (env[name] !== undefined && !isPresent(env[name])) {
      delete env[name];
    }
  }
}

function getNotarizationCredentials(env = process.env) {
  const appleIdNames = ['APPLE_ID', 'APPLE_APP_SPECIFIC_PASSWORD', 'APPLE_TEAM_ID'];
  const apiKeyNames = ['APPLE_API_KEY', 'APPLE_API_KEY_ID', 'APPLE_API_ISSUER'];

  for (const names of [appleIdNames, apiKeyNames]) {
    const present = names.filter((name) => isPresent(env[name]));
    if (present.length > 0 && present.length < names.length) {
      const missing = names.filter((name) => !isPresent(env[name]));
      throw new Error(
        `Incomplete macOS notarization credentials: ${present.join(', ')} is set but ${missing.join(', ')} is missing. ` +
          `Set all of ${names.join(', ')} or leave all of them empty.`,
      );
    }
  }

  if (isPresent(env.APPLE_KEYCHAIN) && !isPresent(env.APPLE_KEYCHAIN_PROFILE)) {
    throw new Error(
      'Incomplete macOS notarization credentials: APPLE_KEYCHAIN is set but APPLE_KEYCHAIN_PROFILE is missing. ' +
        'Set APPLE_KEYCHAIN_PROFILE, or leave both empty.',
    );
  }

  // Keep the same precedence as electron-builder: Apple ID, then API key,
  // then a stored keychain profile.
  if (appleIdNames.every((name) => isPresent(env[name]))) {
    return {
      method: 'appleId',
      appleId: valueOf(env, 'APPLE_ID'),
      appleIdPassword: valueOf(env, 'APPLE_APP_SPECIFIC_PASSWORD'),
      teamId: valueOf(env, 'APPLE_TEAM_ID'),
    };
  }
  if (apiKeyNames.every((name) => isPresent(env[name]))) {
    return {
      method: 'apiKey',
      appleApiKey: valueOf(env, 'APPLE_API_KEY'),
      appleApiKeyId: valueOf(env, 'APPLE_API_KEY_ID'),
      appleApiIssuer: valueOf(env, 'APPLE_API_ISSUER'),
    };
  }
  if (isPresent(env.APPLE_KEYCHAIN_PROFILE)) {
    const credentials = {
      method: 'keychain',
      keychainProfile: valueOf(env, 'APPLE_KEYCHAIN_PROFILE'),
    };
    if (isPresent(env.APPLE_KEYCHAIN)) {
      credentials.keychain = valueOf(env, 'APPLE_KEYCHAIN');
    }
    return credentials;
  }
  return null;
}

function getSigningConfig(env = process.env) {
  clearBlankSigningEnv(env);
  const windowsConfigured = [
    'WIN_CSC_LINK',
    'CSC_LINK',
    'WIN_CSC_KEY_PASSWORD',
    'CSC_KEY_PASSWORD',
  ].some((name) => isPresent(env[name]));
  const macSigningConfigured =
    ['CSC_LINK', 'CSC_NAME', 'CSC_KEYCHAIN'].some((name) => isPresent(env[name])) ||
    valueOf(env, 'CSC_IDENTITY_AUTO_DISCOVERY').toLowerCase() === 'true';
  const notarization = getNotarizationCredentials(env);
  return {
    windows: windowsConfigured,
    mac: macSigningConfigured,
    notarize: macSigningConfigured && notarization != null,
  };
}

function validateSigningSecrets(platform, env = process.env, options = {}) {
  const requireSigning = options.requireSigning === true;

  if (platform === 'windows') {
    const hasLink = isPresent(env.WINDOWS_CSC_LINK);
    const hasPassword = isPresent(env.WINDOWS_CSC_KEY_PASSWORD);
    if (hasLink !== hasPassword) {
      const missing = [
        !hasLink && 'WINDOWS_CSC_LINK',
        !hasPassword && 'WINDOWS_CSC_KEY_PASSWORD',
      ].filter(Boolean);
      throw new Error(
        `Incomplete Windows signing secrets: set both WINDOWS_CSC_LINK and WINDOWS_CSC_KEY_PASSWORD (missing ${missing.join(', ')}).`,
      );
    }
    if (requireSigning && !hasLink) {
      throw new Error(
        'Windows release builds need the WINDOWS_CSC_LINK and WINDOWS_CSC_KEY_PASSWORD repository secrets.',
      );
    }
    return { enabled: hasLink, signed: hasLink, notarized: false };
  }

  if (platform === 'macos') {
    const hasLink = isPresent(env.MAC_CSC_LINK);
    const hasPassword = isPresent(env.MAC_CSC_KEY_PASSWORD);
    const notarizationNames = ['APPLE_ID', 'APPLE_APP_SPECIFIC_PASSWORD', 'APPLE_TEAM_ID'];
    const notarizationPresent = notarizationNames.filter((name) => isPresent(env[name]));
    const hasAny = hasLink || hasPassword || notarizationPresent.length > 0;

    if (!hasAny) {
      if (requireSigning) {
        throw new Error(
          'macOS release builds need MAC_CSC_LINK, MAC_CSC_KEY_PASSWORD, APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD, and APPLE_TEAM_ID repository secrets.',
        );
      }
      return { enabled: false, signed: false, notarized: false };
    }

    if (hasLink !== hasPassword) {
      const missing = [
        !hasLink && 'MAC_CSC_LINK',
        !hasPassword && 'MAC_CSC_KEY_PASSWORD',
      ].filter(Boolean);
      throw new Error(
        `Incomplete macOS signing secrets: set both MAC_CSC_LINK and MAC_CSC_KEY_PASSWORD (missing ${missing.join(', ')}).`,
      );
    }
    if (!hasLink && notarizationPresent.length > 0) {
      throw new Error(
        'macOS notarization secrets are set without a signing certificate. Set MAC_CSC_LINK and MAC_CSC_KEY_PASSWORD too.',
      );
    }
    if (hasLink && notarizationPresent.length < notarizationNames.length) {
      const missing = notarizationNames.filter((name) => !isPresent(env[name]));
      throw new Error(
        `Incomplete macOS notarization secrets: set APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD, and APPLE_TEAM_ID (missing ${missing.join(', ')}).`,
      );
    }
    return { enabled: true, signed: true, notarized: true };
  }

  throw new Error(`Unknown signing platform "${platform}". Use "windows" or "macos".`);
}

module.exports = {
  BLANK_SIGNING_ENV_KEYS,
  getNotarizationCredentials,
  getSigningConfig,
  validateSigningSecrets,
};
