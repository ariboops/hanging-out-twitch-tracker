// Shared by the Electron main process, the preload script, and automated tests.
// Twitch only allows static OAuth redirect URLs, so a normal desktop launch must
// always open on this exact localhost origin and keep its server on this exact port.
const DEFAULT_DESKTOP_PORT = 43117;

// Desktop tests set this explicit test-only override before loading this module,
// so an installed app on the default port cannot block them. Normal launches do not set it.
function resolveDesktopPort() {
  const raw = process.env.HANGING_OUT_TEST_DESKTOP_PORT;
  if (raw === undefined || raw === '') return DEFAULT_DESKTOP_PORT;
  const port = /^\d+$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error('HANGING_OUT_TEST_DESKTOP_PORT must be a whole number from 1024 to 65535.');
  }
  return port;
}

const DESKTOP_PORT = resolveDesktopPort();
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
  DEFAULT_DESKTOP_PORT,
  DESKTOP_PORT,
  DESKTOP_HOST,
  DESKTOP_ORIGIN,
  TWITCH_CALLBACK_PATH,
  DESKTOP_CALLBACK_URL,
  parseHttpUrl,
  resolveDesktopOrigin,
  isUrlForOrigin,
};
