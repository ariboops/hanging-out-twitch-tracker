// Friend stream streaks. A streak counts consecutive live streams of one friend
// that you watched or lurked on by pressing Watch or Lurk while that streamer was live.
// Each watchlist item keeps { current, best, lastStreamAt }: the live stream start
// time of the stream that the current count ends with, or of the last missed stream.

function cleanStreamId(value) {
  if (typeof value !== 'string' || !value) return null;
  return Number.isFinite(Date.parse(value)) ? value : null;
}

/** Validate a stored stream streak. Invalid or missing values start a zero streak. */
export function normalizeStreamStreak(value) {
  if (!value || typeof value !== 'object') return { current: 0, best: 0, lastStreamAt: null };
  const current = Number.isInteger(value.current) && value.current > 0 ? value.current : 0;
  const best = Number.isInteger(value.best) && value.best >= current ? value.best : current;
  const lastStreamAt = cleanStreamId(value.lastStreamAt);
  if (current > 0 && !lastStreamAt) return { current: 0, best, lastStreamAt: null };
  return { current, best, lastStreamAt };
}

/** Count one live stream when the user presses Watch or Lurk during it. Another press on the same stream keeps the count. */
export function watchLiveStream(state, streamStartedAt) {
  const previous = normalizeStreamStreak(state);
  const streamId = cleanStreamId(streamStartedAt);
  if (!streamId) return previous;
  if (previous.current > 0 && previous.lastStreamAt === streamId) return previous;
  const current = previous.current + 1;
  return { current, best: Math.max(previous.best, current), lastStreamAt: streamId };
}

/** Reset a live streak when one of the friend's streams ends without a Watch or Lurk press. */
export function missLiveStream(state, streamStartedAt) {
  const previous = normalizeStreamStreak(state);
  const streamId = cleanStreamId(streamStartedAt);
  if (!streamId || previous.current === 0) return previous;
  if (previous.lastStreamAt === streamId) return previous;
  return { current: 0, best: previous.best, lastStreamAt: streamId };
}

/** Reset the current streak to zero by hand, for example when the streak was lost on Twitch. The best run stays. */
export function resetStreamStreak(state) {
  const previous = normalizeStreamStreak(state);
  return { current: 0, best: previous.best, lastStreamAt: null };
}

/** Check two streak counts for a manual edit. Returns the counts or an error message. */
export function validateStreakCounts(current, best) {
  if (!Number.isSafeInteger(current) || current < 0 || !Number.isSafeInteger(best) || best < 0) {
    return { error: 'Streak counts must be whole numbers, 0 or higher.' };
  }
  if (best < current) return { error: 'Best must be at least the current streak.' };
  return { current, best };
}

/** Set validated counts by hand. Keeps the last counted stream, or uses a fallback marker when none exists. */
export function editStreamStreak(state, current, best, fallbackStreamAt = null) {
  const previous = normalizeStreamStreak(state);
  const lastStreamAt = current > 0 ? cleanStreamId(previous.lastStreamAt) || cleanStreamId(fallbackStreamAt) : null;
  if (current > 0 && !lastStreamAt) return { current: 0, best, lastStreamAt: null };
  return { current, best, lastStreamAt };
}
