// Shared nickname rule for the watchlist UI, API, backups, and tests.
export const NICKNAME_MAX = 40;

/** Collapse whitespace and control characters so a nickname stays one clean line. */
export function normalizeNickname(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001f\u007f\s]+/g, ' ').trim();
}

/** Name to show for a saved streamer: the user's nickname if set, otherwise the Twitch name. */
export function streamerLabel(streamer) {
  const nickname = normalizeNickname(streamer?.nickname);
  return nickname || streamer?.displayName || '';
}
