import { useEffect, useState } from 'react';
import { Clock3, Flame, Heart, History, ListVideo, Sparkles, Star, Tv } from 'lucide-react';
import { api, errorMessage } from '../api';
import { applyAvatarFallback } from '../lib/avatars';
import {
  formatAverageStream,
  formatDuration,
  formatExact,
  formatRelative,
  parseTime,
  predictStreamEnd,
  streamerName,
} from '../lib/format';
import { normalizeRecommendationSettings } from '../../shared/recommend-settings.mjs';
import { HISTORY_RETENTION_DAYS } from '../../shared/recap.mjs';
import { recommendStreamers } from '../lib/recommend';
import type { Hangout, HistoryPayload, RecommendationSettings, Streamer, WeeklyRecap } from '../types';
import { Modal } from './Modal';

interface RecommendCardProps {
  streamers: Streamer[];
  hangout: Hangout | null;
  now: number;
  recommendations: RecommendationSettings;
  onWatch: (login: string) => Promise<void>;
  onJump: (login: string) => void;
}

interface RightRailProps {
  streamers: Streamer[];
  hangout: Hangout | null;
  now: number;
  recommendations: RecommendationSettings;
  showRecommendations: boolean;
  weeklyRecap: WeeklyRecap;
  onWatch: (login: string) => Promise<void>;
  onJump: (login: string) => void;
  onResetStreak: (login: string) => Promise<void>;
}

function RailAvatar({ streamer }: { streamer: Streamer }) {
  return (
    <span className={`avatar-ring ${streamer.isLive ? 'avatar-ring-live' : 'avatar-ring-idle'}`}>
      <img
        className="avatar-32"
        src={streamer.avatarUrl}
        alt=""
        loading="lazy"
        onError={(event) => applyAvatarFallback(event.currentTarget, streamer.displayName, streamer.login.length)}
      />
    </span>
  );
}

export function RecommendCard({ streamers, hangout, now, recommendations, onWatch, onJump }: RecommendCardProps) {
  const total = streamers.length;
  const recommendationSettings = normalizeRecommendationSettings(recommendations);
  const picks = recommendationSettings.enabled
    ? recommendStreamers(streamers, now, hangout?.login ?? null, recommendationSettings)
    : [];
  const recommendationEmpty =
    total === 0
      ? 'Add streamers to get recommendations here.'
      : 'No good picks right now. Check back as streams go on.';
  const visitRule = recommendationSettings.includeNeverVisited
    ? `not visited in ${recommendationSettings.minDays}+ days`
    : `last visited ${recommendationSettings.minDays}+ days ago`;
  const recommendationRule = `Live for ${recommendationSettings.minPercent}%–${recommendationSettings.maxPercent}% of their average stream length, and ${visitRule}.`;

  if (!recommendationSettings.enabled) return null;

  return (
    <section className="rail-card rail-recommend-card" aria-label="Recommended streamers">
      <header className="rail-card-head">
        <h2 className="rail-title">
          <Sparkles size={14} aria-hidden="true" /> Recommended
        </h2>
        {picks.length > 0 && <span className="rail-head-hint">Click to watch</span>}
      </header>

      {picks.length > 0 ? (
        <ul className="rail-list">
          {picks.map(({ streamer, liveMs }) => {
            const name = streamerName(streamer);
            const average = formatAverageStream(streamer.avgSeconds, streamer.avgSamples);
            const liveLabel = formatDuration(liveMs);
            const averageLabel = average.label ?? '—';
            const endPrediction = predictStreamEnd(streamer, now);
            const visitLabel = streamer.lastVisitedAt
              ? `Last visited ${formatRelative(streamer.lastVisitedAt, now).toLowerCase()}`
              : 'Not visited yet';
            return (
              <li key={streamer.login} className="rail-row rail-rec-row">
                <button
                  type="button"
                  className="rail-rec-main"
                  onClick={() => void onWatch(streamer.login)}
                  aria-label={`Watch ${name}: live ${liveLabel}, avg ${averageLabel}, ${
                    endPrediction ? `${endPrediction.label.toLowerCase()}, ` : ''
                  }${visitLabel.toLowerCase()}`}
                  title="Watch, mark visited, and copy your hangout statement"
                >
                  <RailAvatar streamer={streamer} />
                  <span className="rail-row-text">
                    <strong>{name}</strong>
                    <small
                      className="rail-rec-stat"
                      title={`Live for ${liveLabel}. ${average.title} (${averageLabel}).`}
                    >
                      Live {liveLabel} · avg {averageLabel}
                    </small>
                    {endPrediction && (
                      <small className="rail-end-soon" title={endPrediction.title}>
                        <Clock3 size={11} aria-hidden="true" /> {endPrediction.label}
                      </small>
                    )}
                    <small
                      title={
                        streamer.lastVisitedAt
                          ? `Last visited ${formatExact(streamer.lastVisitedAt)}`
                          : 'Not visited yet'
                      }
                    >
                      {visitLabel}
                    </small>
                  </span>
                </button>
                <button
                  type="button"
                  className="rail-rec-jump"
                  onClick={() => onJump(streamer.login)}
                  aria-label={`Show ${name} in the watchlist`}
                  title="Show in watchlist"
                >
                  <ListVideo size={15} aria-hidden="true" />
                  <span className="rail-rec-jump-label">Show in list</span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="rail-empty">{recommendationEmpty}</p>
      )}

      <p className="rail-footnote" title={recommendationRule}>
        <Sparkles size={12} aria-hidden="true" /> {recommendationSettings.minPercent}–
        {recommendationSettings.maxPercent}% of their usual stream length and{' '}
        {recommendationSettings.includeNeverVisited
          ? `not visited in ${recommendationSettings.minDays}+ days.`
          : `last visited ${recommendationSettings.minDays}+ days ago.`}
      </p>
    </section>
  );
}

function HangoutLogModal({
  open,
  onClose,
  streamers,
  onResetStreak,
}: {
  open: boolean;
  onClose: () => void;
  streamers: Streamer[];
  onResetStreak: (login: string) => Promise<void>;
}) {
  const [data, setData] = useState<HistoryPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setError('');
    api<HistoryPayload>('/history')
      .then((payload) => {
        if (!cancelled) setData(payload);
      })
      .catch((loadError) => {
        if (!cancelled) setError(errorMessage(loadError));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  const nameFor = (login: string) => {
    const streamer = streamers.find((candidate) => candidate.login === login);
    return streamer ? streamerName(streamer) : `@${login}`;
  };
  const events = data?.events ?? [];
  const retention = data?.retentionDays ?? HISTORY_RETENTION_DAYS;
  const streamStreaks = [...streamers]
    .filter((streamer) => streamer.streamStreak >= 1)
    .sort(
      (a, b) =>
        b.streamStreak - a.streamStreak ||
        b.streamStreakBest - a.streamStreakBest ||
        streamerName(a).localeCompare(streamerName(b)),
    );

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Hangout log"
      subtitle={`Hangouts and visits from the last ${retention} days.`}
    >
      {streamStreaks.length > 0 && (
        <div className="log-streaks" aria-label="Stream streaks">
          <h3 className="log-streaks-title">
            <Flame size={13} aria-hidden="true" /> Stream streaks
          </h3>
          <ul className="log-streak-list">
            {streamStreaks.map((streamer) => (
              <li key={streamer.login}>
                <strong>{streamerName(streamer)}</strong>
                <span>
                  <Flame size={11} aria-hidden="true" /> {streamer.streamStreak}{' '}
                  {streamer.streamStreak === 1 ? 'stream' : 'streams'} in a row
                  {streamer.streamStreakBest > streamer.streamStreak ? ` · best ${streamer.streamStreakBest}` : ''}
                </span>
                <button
                  type="button"
                  className="log-streak-reset"
                  onClick={() => void onResetStreak(streamer.login)}
                  aria-label={`Reset streak for ${streamerName(streamer)}`}
                  title="Reset this streak to 0. The best streak stays."
                >
                  Reset
                </button>
              </li>
            ))}
          </ul>
          <p className="log-streaks-note">
            Press Watch while a friend is live to count that stream. A stream that ends without Watch resets the streak.
            Reset sets a streak to 0 by hand and keeps the best run.
          </p>
        </div>
      )}
      {loading ? (
        <p className="log-empty">Opening your log…</p>
      ) : error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : events.length === 0 ? (
        <p className="log-empty">Nothing logged yet. Press Watch or mark a visit, and it will show up here.</p>
      ) : (
        <ul className="log-list">
          {events.map((event, index) => (
            <li key={`${event.at}-${event.login}-${event.type}-${index}`} className="log-row">
              <span className={`log-icon ${event.type === 'hangout' ? 'is-hangout' : 'is-visit'}`} aria-hidden="true">
                {event.type === 'hangout' ? <Clock3 size={15} /> : <Heart size={15} />}
              </span>
              <span className="log-text">
                <strong>{nameFor(event.login)}</strong>
                <small>{event.type === 'hangout' ? 'Started a hangout' : 'Marked a visit'}</small>
              </span>
              <span className="log-time" title={formatExact(event.at)}>
                {new Date(event.at).toLocaleString(undefined, {
                  month: 'short',
                  day: 'numeric',
                  hour: 'numeric',
                  minute: '2-digit',
                })}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}

export function RightRail({
  streamers,
  hangout,
  now,
  recommendations,
  showRecommendations,
  weeklyRecap,
  onWatch,
  onJump,
  onResetStreak,
}: RightRailProps) {
  const total = streamers.length;
  const favoriteCount = streamers.filter((streamer) => streamer.favorite).length;
  const activeStreamer = hangout ? streamers.find((streamer) => streamer.login === hangout.login) ?? null : null;

  const visitedRecently = streamers
    .map((streamer) => ({ streamer, visitedAt: parseTime(streamer.lastVisitedAt) }))
    .filter((entry) => entry.visitedAt !== null)
    .sort(
      (a, b) =>
        (b.visitedAt ?? 0) - (a.visitedAt ?? 0) || streamerName(a.streamer).localeCompare(streamerName(b.streamer)),
    )
    .map((entry) => entry.streamer);
  const recentHangouts = (
    activeStreamer
      ? [activeStreamer, ...visitedRecently.filter((streamer) => streamer.login !== activeStreamer.login)]
      : visitedRecently
  ).slice(0, 4);

  const recommendationSettings = normalizeRecommendationSettings(recommendations);
  const hasRecommendations = showRecommendations && recommendationSettings.enabled;
  const recapText = `${weeklyRecap.hangouts} ${weeklyRecap.hangouts === 1 ? 'hangout' : 'hangouts'} this week · ${weeklyRecap.friendsVisited} ${weeklyRecap.friendsVisited === 1 ? 'friend' : 'friends'} visited.`;
  const [logOpen, setLogOpen] = useState(false);
  const nameFor = (login: string) => {
    const streamer = streamers.find((candidate) => candidate.login === login);
    return streamer ? streamerName(streamer) : `@${login}`;
  };
  const topFriend = weeklyRecap.topFriend ? nameFor(weeklyRecap.topFriend) : null;
  const newFriend = weeklyRecap.newFriend ? nameFor(weeklyRecap.newFriend) : null;
  const topStreak =
    [...streamers]
      .filter((streamer) => streamer.streamStreak >= 1)
      .sort(
        (a, b) =>
          b.streamStreak - a.streamStreak ||
          b.streamStreakBest - a.streamStreakBest ||
          streamerName(a).localeCompare(streamerName(b)),
      )[0] ?? null;
  const isCalendar = weeklyRecap.range === 'calendar';
  const recapNote = isCalendar ? 'Counts this calendar week (from Monday).' : 'Counts the last 7 days.';
  const startsLabel = weeklyRecap.startsAt
    ? new Date(weeklyRecap.startsAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
    : null;
  const recapTitle = `${recapNote}${startsLabel ? ` Started ${startsLabel} at ${new Date(weeklyRecap.startsAt ?? '').toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}.` : ''}`;

  return (
    <>
    <aside
      className="right-rail"
      aria-label={
        hasRecommendations
          ? 'Recommendations, recent hangouts and watchlist summary'
          : 'Recent hangouts and watchlist summary'
      }
    >
      {hasRecommendations && (
        <RecommendCard
          streamers={streamers}
          hangout={hangout}
          now={now}
          recommendations={recommendations}
          onWatch={onWatch}
          onJump={onJump}
        />
      )}

      <section className="rail-card" aria-label="Recent hangouts">
        <header className="rail-card-head">
          <h2 className="rail-title">
            <Clock3 size={14} aria-hidden="true" /> Recent Hangouts
          </h2>
        </header>

        {recentHangouts.length > 0 ? (
          <ul className="rail-list">
            {recentHangouts.map((streamer) => {
              const active = hangout?.login === streamer.login;
              return (
                <li key={streamer.login} className={`rail-row ${active ? 'is-current' : ''}`}>
                  <RailAvatar streamer={streamer} />
                  <span className="rail-row-text">
                    <strong>{streamerName(streamer)}</strong>
                    <small>@{streamer.login}</small>
                  </span>
                  <span className={`rail-row-meta ${active ? 'is-now' : ''}`}>
                    {active ? 'Now' : formatRelative(streamer.lastVisitedAt, now)}
                  </span>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="rail-empty">No hangouts yet. Press Watch on a friend to start one.</p>
        )}
      </section>

      <section className="rail-card rail-snapshot-card" aria-label="Watchlist snapshot">
        <header className="rail-card-head">
          <h2 className="rail-title">
            <Tv size={14} aria-hidden="true" /> Watchlist Snapshot
          </h2>
        </header>
        <p className="rail-snapshot-line">
          <span>
            Tracked: <strong>{total}</strong>
          </span>
          <span className="rail-dot" aria-hidden="true">
            ·
          </span>
          <span>
            <Star size={13} aria-hidden="true" /> Favorites: <strong>{favoriteCount}</strong>
          </span>
        </p>
        <p className="rail-recap-line" title={recapTitle}>
          <Sparkles size={12} aria-hidden="true" />
          <span>{recapText}</span>
        </p>
        <p className="rail-recap-note">{recapNote}</p>
        {(topFriend || newFriend || topStreak) && (
          <ul className="rail-wrap-list" aria-label="This week's highlights">
            {topFriend && (
              <li>
                <Heart size={12} aria-hidden="true" />
                <span>
                  Top friend: <strong>{topFriend}</strong>
                </span>
              </li>
            )}
            {newFriend && (
              <li>
                <Sparkles size={12} aria-hidden="true" />
                <span>
                  New friend: <strong>{newFriend}</strong>
                </span>
              </li>
            )}
            {topStreak && (
              <li>
                <Flame size={12} aria-hidden="true" />
                <span>
                  {streamerName(topStreak)}: <strong>{topStreak.streamStreak}-stream</strong> streak
                </span>
                {topStreak.streamStreakBest > topStreak.streamStreak && (
                  <span className="rail-streak-best" title="Longest streak for this friend">
                    Best {topStreak.streamStreakBest}
                  </span>
                )}
              </li>
            )}
          </ul>
        )}
        <button type="button" className="rail-log-btn" onClick={() => setLogOpen(true)}>
          <History size={13} aria-hidden="true" /> Open hangout log
        </button>
      </section>
    </aside>
    <HangoutLogModal
      open={logOpen}
      onClose={() => setLogOpen(false)}
      streamers={streamers}
      onResetStreak={onResetStreak}
    />
    </>
  );
}
