// Installer configuration for electron-builder.
// Build with: npm run dist:win, npm run dist:mac, or npm run dist:linux.
// On Linux, dist:win uses scripts/build-win-installer.mjs (UninstallerReader fallback; no Wine needed).
//
// Signing is optional for local builds; builds stay unsigned/ad-hoc when no
// certificate is set. When credentials are present, signing is required and a
// bad/missing certificate fails the build instead of silently producing an
// unsigned installer.
// - Windows: set WIN_CSC_LINK (base64 .pfx, file path, or URL) and
//   WIN_CSC_KEY_PASSWORD (CSC_LINK/CSC_KEY_PASSWORD also work). In CI use the
//   WINDOWS_CSC_LINK / WINDOWS_CSC_KEY_PASSWORD repository secrets.
// - macOS: set CSC_LINK (base64 .p12 or file path) and CSC_KEY_PASSWORD, or
//   CSC_NAME for a certificate already in a keychain. With a certificate,
//   hardened runtime turns on. Notarization uses
//   APPLE_ID + APPLE_APP_SPECIFIC_PASSWORD + APPLE_TEAM_ID, or
//   APPLE_API_KEY + APPLE_API_KEY_ID + APPLE_API_ISSUER, or
//   APPLE_KEYCHAIN_PROFILE (with optional APPLE_KEYCHAIN). In CI use
//   MAC_CSC_LINK / MAC_CSC_KEY_PASSWORD and the APPLE_ID secrets. Without a
//   certificate the macOS build uses a local ad-hoc signature.
// GitHub Actions sets optional secrets to empty strings when they are missing.
// The shared signing helper removes blank values first and rejects partial
// notarization credentials.

const path = require('node:path');
const { getSigningConfig } = require('./scripts/signing-config.cjs');

const signing = getSigningConfig(process.env);
const windowsSigning = signing.windows;
const macSigning = signing.mac;
const macNotarization = signing.notarize;

module.exports = {
  appId: 'com.hangingout.app',
  productName: 'Hanging Out',
  copyright: 'Copyright © 2026 Hanging Out',

  directories: {
    output: 'release',
    buildResources: 'build',
  },

  files: [
    'dist/**/*',
    'electron/**/*',
    'server/**/*',
    'shared/**/*',
    'package.json',
  ],

  // The embedded server is loaded with a dynamic ESM import. Keeping the app
  // unpacked avoids ESM-in-asar problems and lets the server read its files normally.
  asar: false,
  npmRebuild: false,

  win: {
    target: ['nsis'],
    icon: 'build/icon.ico',
    // Put the friend setup guide in the installed folder beside the app.
    extraFiles: ['FRIEND-SETUP.md'],
    artifactName: 'HangingOut-Setup-${version}-${arch}.${ext}',
    forceCodeSigning: windowsSigning,
    ...(windowsSigning
      ? {
          signtoolOptions: {
            signingHashAlgorithms: ['sha256'],
            rfc3161TimeStampServer: 'http://timestamp.digicert.com',
          },
        }
      : {}),
  },

  nsis: {
    oneClick: false,
    perMachine: false,
    allowToChangeInstallationDirectory: true,
    createDesktopShortcut: 'always',
    createStartMenuShortcut: true,
    shortcutName: 'Hanging Out',
    uninstallDisplayName: 'Hanging Out ${version}',
    deleteAppDataOnUninstall: false,
  },

  mac: {
    target: ['dmg'],
    icon: 'build/icon.icns',
    // On macOS, extraFiles copies into Contents and breaks codesign. Keep the
    // friend setup guide inside Resources, which is part of the signed app.
    extraResources: ['FRIEND-SETUP.md'],
    category: 'public.app-category.social-networking',
    artifactName: 'HangingOut-${version}-${arch}.${ext}',
    gatekeeperAssess: false,
    ...(macSigning
      ? {
          hardenedRuntime: true,
          forceCodeSigning: true,
          notarize: false,
        }
      : { identity: '-', hardenedRuntime: false, notarize: false }),
  },

  // Notarize and staple the app after signing, then the finished DMG after it
  // is built. The hooks retry transient Apple service errors.
  ...(macNotarization
    ? {
        afterSign: path.resolve(__dirname, 'scripts/notarize-mac.cjs'),
        afterAllArtifactBuild: path.resolve(__dirname, 'scripts/notarize-mac.cjs'),
      }
    : {}),

  dmg: {
    title: 'Hanging Out ${version}',
    iconSize: 104,
    contents: [
      { x: 140, y: 190 },
      { x: 410, y: 190, type: 'link', path: '/Applications' },
    ],
    // Stapling the notarized DMG changes its bytes, so do not write a blockmap
    // or update file before stapling.
    ...(macNotarization ? { writeUpdateInfo: false } : {}),
  },

  linux: {
    target: ['AppImage', 'deb'],
    icon: 'build/icons',
    // Put the friend setup guide in the installed folder beside the app.
    extraFiles: ['FRIEND-SETUP.md'],
    category: 'AudioVideo',
    executableName: 'hanging-out',
    syncDesktopName: true,
    synopsis: 'Cozy Twitch watchlist with live timers and a tray companion',
    description:
      'Hanging Out is a cozy shared Twitch watchlist with live status, timers, follow import, friendly alerts, and a system tray companion.',
    maintainer: 'Hanging Out <noreply@hangingout.app>',
    artifactName: 'HangingOut-${version}-${arch}.${ext}',
  },

  appImage: {
    artifactName: 'HangingOut-${version}-${arch}.${ext}',
  },

  deb: {
    artifactName: 'hanging-out_${version}_${arch}.${ext}',
  },
};
