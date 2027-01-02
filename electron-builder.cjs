// Installer configuration for electron-builder.
// Build with: npm run dist:win, npm run dist:mac, or npm run dist:linux.
// On Linux, dist:win uses scripts/build-win-installer.mjs (UninstallerReader fallback; no Wine needed).
//
// Signing is optional; builds stay unsigned/ad-hoc when no certificate is set.
// - Windows: set CSC_LINK (base64 .pfx or file path) and CSC_KEY_PASSWORD, or
//   the WINDOWS_CSC_LINK / WINDOWS_CSC_KEY_PASSWORD repository secrets in CI.
// - macOS: set CSC_LINK (or CSC_NAME) and CSC_KEY_PASSWORD, or the
//   MAC_CSC_LINK / MAC_CSC_KEY_PASSWORD repository secrets in CI. With a
//   certificate, hardened runtime turns on and electron-builder notarizes when
//   APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD and APPLE_TEAM_ID are set.
//   Without a certificate the macOS build uses a local ad-hoc signature.

// GitHub Actions sets optional signing variables to empty strings when the
// matching secrets are missing. electron-builder treats an empty CSC_LINK on
// macOS as a certificate path and fails, so remove blank values first.
for (const name of ['CSC_LINK', 'CSC_KEY_PASSWORD', 'APPLE_ID', 'APPLE_APP_SPECIFIC_PASSWORD', 'APPLE_TEAM_ID']) {
  if (process.env[name] !== undefined && !process.env[name].trim()) delete process.env[name];
}

const hasValue = (name) => Boolean((process.env[name] || '').trim());
const macSigningConfigured =
  hasValue('CSC_LINK') || hasValue('CSC_NAME') || process.env.CSC_IDENTITY_AUTO_DISCOVERY === 'true';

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
    ...(macSigningConfigured
      ? { hardenedRuntime: true }
      : { identity: '-', hardenedRuntime: false }),
  },

  dmg: {
    title: 'Hanging Out ${version}',
    iconSize: 104,
    contents: [
      { x: 140, y: 190 },
      { x: 410, y: 190, type: 'link', path: '/Applications' },
    ],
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
