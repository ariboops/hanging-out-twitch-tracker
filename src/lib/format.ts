import { streamerLabel } from '../../shared/nickname.mjs';
import type { AlertMode } from '../types';

export function parseTime(value: string | null | undefined): number | null {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** Short, human duration for live timers and averages. Example: 2h 14m, 47m, 18s. */
export function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m`;
  return `${seconds}s`;
}

/** Sidebar hangout timer. Example: 01:23:45 or 1d 01:23:45. */
export function formatClock(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (value: number) => String(value).padStart(2, '0');
  const clock = `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
  return days > 0 ? `${days}d ${clock}` : clock;
}

export function formatRelative(value: string | null | undefined, now: number): string {
  const time = parseTime(value);
  if (time === null) return 'Never';
  const diff = Math.max(0, now - time);
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return 'Yesterday';
  if (days < 30) return `${days} days ago`;
  if (days < 365) {
    const months = Math.floor(days / 30);
    return months === 1 ? '1 month ago' : `${months} months ago`;
  }
  const years = Math.floor(days / 365);
  return years === 1 ? '1 year ago' : `${years} years ago`;
}

export function formatExact(value: string | null | undefined): string {
  const time = parseTime(value);
  if (time === null) return 'Not visited yet';
  return new Date(time).toLocaleString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function formatCount(value: number): string {
  return new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(value);
}

export function firstName(displayName: string): string {
  return displayName.trim().split(/\s+/)[0] || displayName;
}

/** Name to show for a saved streamer: the user's nickname if set, otherwise the Twitch name. */
export function streamerName(streamer: { displayName: string; nickname?: string | null }): string {
  return streamerLabel(streamer);
}

export function greetingFor(date: Date): string {
  const hour = date.getHours();
  if (hour < 5) return 'Up late';
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

export function alertModeLabel(alertMode: AlertMode): string {
  if (alertMode === 'off') return 'Alerts off';
  if (alertMode === 'all') return 'Everyone alerts';
  return 'Favorites alerts';
}

/** Average stream length and tooltip shared by the watchlist table and the hangout card. */
export function formatAverageStream(
  avgSeconds: number | null | undefined,
  samples: number,
): { label: string | null; title: string } {
  if (!avgSeconds) return { label: null, title: 'Not enough stream history yet' };
  const title =
    samples > 0
      ? `Average of ${samples} recent ${samples === 1 ? 'stream' : 'streams'}`
      : 'Average stream length';
  return { label: formatDuration(avgSeconds * 1000), title };
}

/** Usual stream start time, shown in the viewer's local time. Minute is UTC minute-of-day. */
export function formatUsualStart(
  minute: number | null | undefined,
  samples: number,
): { label: string | null; title: string } {
  if (minute === null || minute === undefined || !Number.isFinite(minute) || minute < 0 || minute >= 1440) {
    return { label: null, title: 'Not enough stream history yet' };
  }
  // Use today's date so the current daylight-saving offset applies, then let the browser convert to local time.
  const start = new Date();
  start.setUTCHours(0, minute, 0, 0);
  const time = start.toLocaleTimeString(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  });
  const title =
    samples > 0
      ? `Usually goes live around this time, from ${samples} recent ${samples === 1 ? 'stream' : 'streams'}. Shown in your local time.`
      : 'Usual start time in your local time';
  return { label: `Usually ${time}`, title };
}

const END_SOON_WINDOW_MS = 30 * 60 * 1000;
const END_ANY_MINUTE_WINDOW_MS = 3 * 60 * 1000;
const END_OVERDUE_GRACE_RATIO = 1.2;

export interface StreamEndPrediction {
  kind: 'soon' | 'any-minute';
  minutes: number | null;
  label: string;
  shortLabel: string;
  valueLabel: string;
  title: string;
}

/**
 * Predict a likely stream end from the saved average length. A stream counts as
 * likely to end soon in the last 30 minutes before its average end, in the final
 * 3 minutes, and up to 20% past the average. Offline streams and streams with no
 * usable history return null.
 */
export function predictStreamEnd(
  streamer: { isLive: boolean; liveStartedAt?: string | null; avgSeconds?: number | null },
  now: number,
): StreamEndPrediction | null {
  if (!streamer.isLive) return null;
  const avgSeconds = streamer.avgSeconds;
  if (!avgSeconds || !Number.isFinite(avgSeconds) || avgSeconds <= 0) return null;
  const started = parseTime(streamer.liveStartedAt);
  if (started === null) return null;
  const liveMs = now - started;
  if (!Number.isFinite(liveMs) || liveMs <= 0) return null;

  const avgMs = avgSeconds * 1000;
  const remainingMs = avgMs - liveMs;
  if (remainingMs > END_SOON_WINDOW_MS || liveMs > avgMs * END_OVERDUE_GRACE_RATIO) return null;

  const averageLabel = formatDuration(avgMs);
  if (remainingMs <= END_ANY_MINUTE_WINDOW_MS) {
    return {
      kind: 'any-minute',
      minutes: null,
      label: 'Likely ending any minute',
      shortLabel: 'Likely ends soon',
      valueLabel: 'Any minute',
      title: `Likely to end any minute now. Their streams usually last about ${averageLabel}.`,
    };
  }

  const minutes = Math.max(5, Math.round(remainingMs / (5 * 60 * 1000)) * 5);
  return {
    kind: 'soon',
    minutes,
    label: `Likely ends in ~${minutes}m`,
    shortLabel: `Likely ends ~${minutes}m`,
    valueLabel: `In ~${minutes} min`,
    title: `Likely to end in about ${minutes} minutes, based on their ${averageLabel} average stream length.`,
  };
}
