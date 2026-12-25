import { normalizeRecommendationSettings } from '../../shared/recommend-settings.mjs';
import { streamerName } from './format.ts';
import type { RecommendationSettings, Streamer } from '../types';

export const RECOMMENDATION_LIMIT = 3;

const DAY_MS = 24 * 60 * 60 * 1000;

export interface StreamerRecommendation {
  streamer: Streamer;
  liveMs: number;
  ratio: number;
  daysSinceVisit: number | null;
}

function parseDate(value: string | null | undefined): number | null {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Live streamers whose current stream is near their usual length and that you have
 * not visited for a while. Closest to their average comes first; ties go to the
 * longest since the last visit. Never-visited streamers count as overdue unless
 * settings.includeNeverVisited is false. Returns no picks when settings.enabled is false.
 */
export function recommendStreamers(
  streamers: Streamer[],
  now: number,
  activeLogin: string | null = null,
  settings?: Partial<RecommendationSettings>,
): StreamerRecommendation[] {
  const config = normalizeRecommendationSettings(settings);
  if (!config.enabled) return [];

  const minRatio = config.minPercent / 100;
  const maxRatio = config.maxPercent / 100;
  const picks: StreamerRecommendation[] = [];

  for (const streamer of streamers) {
    if (!streamer.isLive || streamer.login === activeLogin) continue;
    if (!streamer.avgSeconds || streamer.avgSeconds <= 0) continue;

    const started = parseDate(streamer.liveStartedAt);
    if (started === null) continue;
    const liveMs = now - started;
    if (liveMs <= 0) continue;

    const ratio = liveMs / (streamer.avgSeconds * 1000);
    if (ratio < minRatio || ratio > maxRatio) continue;

    let daysSinceVisit: number | null = null;
    if (streamer.lastVisitedAt) {
      const visited = parseDate(streamer.lastVisitedAt);
      if (visited === null) continue;
      const sinceVisit = now - visited;
      if (sinceVisit < config.minDays * DAY_MS) continue;
      daysSinceVisit = sinceVisit / DAY_MS;
    } else if (!config.includeNeverVisited) {
      continue;
    }

    picks.push({ streamer, liveMs, ratio, daysSinceVisit });
  }

  return picks
    .sort((a, b) => {
      const byCloseness = Math.abs(a.ratio - 1) - Math.abs(b.ratio - 1);
      if (byCloseness !== 0) return byCloseness;
      const aDays = a.daysSinceVisit ?? Number.POSITIVE_INFINITY;
      const bDays = b.daysSinceVisit ?? Number.POSITIVE_INFINITY;
      if (aDays !== bDays) return bDays - aDays;
      return streamerName(a.streamer).localeCompare(streamerName(b.streamer));
    })
    .slice(0, RECOMMENDATION_LIMIT);
}
