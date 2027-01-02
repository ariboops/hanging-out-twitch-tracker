// Shared by the API server and test fixtures so serialized payloads cannot drift.

import { normalizeRecapRange } from './recap.mjs';
import { normalizeStreamStreak } from './streaks.mjs';
import { normalizeRecommendationSettings } from './recommend-settings.mjs';
import { normalizeNickname } from './nickname.mjs';
import { normalizeTheme } from './themes.mjs';

export function serializeStreamer(channel, item) {
  const startMinute =
    Number.isInteger(channel.avgStartMinute) && channel.avgStartMinute >= 0 && channel.avgStartMinute < 1440
      ? channel.avgStartMinute
      : null;
  const streamStreak = normalizeStreamStreak(item.streamStreak);
  return {
    login: channel.login,
    displayName: channel.displayName,
    nickname: normalizeNickname(item.nickname) || null,
    avatarUrl: channel.avatarUrl,
    isLive: Boolean(channel.isLive),
    liveStartedAt: channel.isLive ? channel.liveStartedAt : null,
    liveTitle: channel.liveTitle || null,
    gameName: channel.gameName || null,
    viewerCount: channel.viewerCount || 0,
    avgSeconds: channel.avgSeconds > 0 ? Math.round(channel.avgSeconds) : null,
    avgSamples: channel.avgSamples || 0,
    avgStartMinute: startMinute,
    avgStartSamples: startMinute === null ? 0 : channel.avgStartSamples || 0,
    favorite: Boolean(item.favorite),
    addedAt: item.addedAt,
    lastVisitedAt: item.lastVisitedAt || null,
    lastLurkedAt: item.lastLurkedAt || null,
    streamStreak: streamStreak.current,
    streamStreakBest: streamStreak.best,
  };
}

/** Map a user's watchlist to public streamers, skipping channels that no longer exist. */
export function serializeStreamers(channels, watchlist) {
  const streamers = [];
  for (const item of watchlist) {
    const channel = channels[item.login];
    if (channel) streamers.push(serializeStreamer(channel, item));
  }
  return streamers;
}

export function publicUser(user) {
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    email: user.email || null,
    avatarSeed: user.avatarSeed ?? 0,
    avatarUrl: user.avatarUrl,
    alertMode: user.alertMode || 'favorites',
    soundEnabled: user.soundEnabled !== false,
    notifyEnabled: Boolean(user.notifyEnabled),
    recommendations: normalizeRecommendationSettings(user.recommendations),
    recapRange: normalizeRecapRange(user.recapRange),
    theme: normalizeTheme(user.theme),
    launchAtLogin: Boolean(user.launchAtLogin),
    hasRecoveryCode: Boolean(user.recoveryCodeHash),
    createdAt: user.createdAt,
  };
}
