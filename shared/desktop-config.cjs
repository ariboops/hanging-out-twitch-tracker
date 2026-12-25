// Shared by the Electron main process and the automated import tests.
// Twitch only allows static OAuth redirect URLs, so the desktop app must always
// open on this exact localhost origin and keep its server on this exact port.
const DESKTOP_PORT = 43117;
const DESKTOP_HOST = 'localhost';
const DESKTOP_ORIGIN = `http://localhost:${DESKTOP_PORT}`;
const TWITCH_CALLBACK_PATH = '/api/twitch/import/callback';
const DESKTOP_CALLBACK_URL = `${DESKTOP_ORIGIN}${TWITCH_CALLBACK_PATH}`;

module.exports = {
  DESKTOP_PORT,
  DESKTOP_HOST,
  DESKTOP_ORIGIN,
  TWITCH_CALLBACK_PATH,
  DESKTOP_CALLBACK_URL,
};
