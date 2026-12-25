// Shared by the Electron main process, the preload script, and automated tests.
// Twitch only allows static OAuth redirect URLs, so the desktop app must always
// open on this exact localhost origin and keep its server on this exact port.
const DESKTOP_PORT = 43117;
const DESKTOP_HOST = 'localhost';
const DESKTOP_ORIGIN = `http://localhost:${DESKTOP_PORT}`;
const TWITCH_CALLBACK_PATH = '/api/twitch/import/callback';
const DESKTOP_CALLBACK_URL = `${DESKTOP_ORIGIN}${TWITCH_CALLBACK_PATH}`;

function parseHttpUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === 'http:' || url.protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
}

/** Local origin the app window may show. A Vite dev URL replaces the packaged origin during development. */
function resolveDesktopOrigin(devServerUrl = '') {
  return parseHttpUrl(devServerUrl)?.origin || DESKTOP_ORIGIN;
}

function isUrlForOrigin(value, origin) {
  const url = parseHttpUrl(value);
  return Boolean(url && url.origin === origin);
}

module.exports = {
  DESKTOP_PORT,
  DESKTOP_HOST,
  DESKTOP_ORIGIN,
  TWITCH_CALLBACK_PATH,
  DESKTOP_CALLBACK_URL,
  parseHttpUrl,
  resolveDesktopOrigin,
  isUrlForOrigin,
};
