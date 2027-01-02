#!/usr/bin/env node
'use strict';

const { validateSigningSecrets } = require('./signing-config.cjs');

const platform = process.argv[2];
const requireSigning = process.env.REQUIRE_SIGNING === '1';

try {
  const state = validateSigningSecrets(platform, process.env, { requireSigning });
  if (platform === 'windows') {
    console.log(
      state.enabled
        ? 'Windows signing secrets are set. Installers will be signed.'
        : 'Windows signing secrets are not set. Build will be unsigned.',
    );
  } else {
    console.log(
      state.enabled
        ? 'macOS signing and notarization secrets are set. Build will be signed and notarized.'
        : 'macOS signing secrets are not set. Build will be ad-hoc signed.',
    );
  }
} catch (error) {
  console.error(`::error::${error.message}`);
  process.exitCode = 1;
}
