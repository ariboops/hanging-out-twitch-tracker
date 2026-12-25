import { createDemoDb } from '../server/store.mjs';
import { publicUser, serializeStreamers } from '../shared/payload.mjs';
import { weeklyWrap } from '../shared/recap.mjs';

/** Map the demo Mia account into the user, streamer, and recap data used by the app payload. */
export function getDemoAccountPayload(now = Date.now()) {
  const db = createDemoDb(now);
  const account = db.users.find((candidate) => candidate.id === 'demo-mia');
  if (!account) throw new Error('Demo account demo-mia is missing.');
  return {
    user: publicUser(account),
    streamers: serializeStreamers(db.channels, account.watchlist),
    weeklyRecap: weeklyWrap(account.history, now),
  };
}
