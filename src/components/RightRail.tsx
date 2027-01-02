import { useEffect, useState } from 'react';
import { Clock3, Flame, Moon, Heart, History, ListVideo, Sparkles, Star, Tv } from 'lucide-react';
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
import { lurkCapacity as getLurkCapacity } from '../../shared/lurks.mjs';
import { HISTORY_RETENTION_DAYS } from '../../shared/recap.mjs';
import { recommendStreamers } from '../lib/recommend';
import type {
  Hangout,
  HistoryPayload,
  LurkSlots,
  RecommendationSettings,
  Streamer,
  WeeklyRecap,
} from '../types';
import { Modal } from './Modal';
import { StreakManagerModal, rankedStreaks } from './StreakManagerModal';

interface RecommendCardProps {
  streamers: Streamer[];
  hangout: Hangout | null;
  lurks: LurkSlots;
  now: number;
  recommendations: RecommendationSettings;
  onWatch: (login: string) => Promise<void>;
  onLurk: (login: string) => Promise<void>;
  onJump: (login: string) => void;
}

interface RightRailProps {
  streamers: Streamer[];
  hangout: Hangout | null;
  lurks: LurkSlots;
  now: number;
  recommendations: RecommendationSettings;
  showRecommendations: boolean;
  weeklyRecap: WeeklyRecap;
  onWatch: (login: string) => Promise<void>;
  onLurk: (login: string) => Promise<void>;
  onJump: (login: string) => void;
  onResetStreak: (login: string) => Promise<void>;
  onEditStreak: (login: string, current: number, best: number) => Promise<boolean>;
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

function RecommendRow({
  streamer,
  liveMs,
  now,
  kind,
  onAction,
  onJump,
}: {
  streamer: Streamer;
  liveMs: number;
  now: number;
  kind: 'hangout' | 'lurk';
  onAction: (login: string) => Promise<void>;
  onJump: (login: string) => void;
}) {
  const isLurk = kind === 'lurk';
  const name = streamerName(streamer);
  const average = formatAverageStream(streamer.avgSeconds, streamer.avgSamples);
  const liveLabel = formatDuration(liveMs);
  const averageLabel = average.label ?? '—';
  const endPrediction = predictStreamEnd(streamer, now);
  const lastTime = isLurk ? streamer.lastLurkedAt : streamer.lastVisitedAt;
  const seenVerb = isLurk ? 'Last lurked' : 'Last visited';
  const notSeen = isLurk ? 'Not lurked yet' : 'Not visited yet';
  const seenLabel = lastTime ? `${seenVerb} ${formatRelative(lastTime, now).toLowerCase()}` : notSeen;
  return (
    <li className={`rail-row ${isLurk ? 'rail-lurk-row' : 'rail-rec-row'}`}>
      <button
        type="button"
        className={`rail-rec-main${isLurk ? ' rail-lurk-main' : ''}`}
        onClick={() => void onAction(streamer.login)}
        aria-label={`${isLurk ? 'Lurk on' : 'Watch'} ${name}: live ${liveLabel}, avg ${averageLabel}, ${
          endPrediction ? `${endPrediction.label.toLowerCase()}, ` : ''
        }${seenLabel.toLowerCase()}`}
        title={
          isLurk
            ? 'Start a lurk and copy your lurk statement'
            : 'Watch, mark visited, and copy your hangout statement'
        }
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
          <small title={lastTime ? `${seenVerb} ${formatExact(lastTime)}` : notSeen}>{seenLabel}</small>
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
}

export function RecommendCard({
  streamers,
  hangout,
  lurks,
  now,
  recommendations,
  onWatch,
  onLurk,
  onJump,
}: RecommendCardProps) {
  const [tab, setTab] = useState<'hangout' | 'lurk'>('hangout');
  const total = streamers.length;
  const recommendationSettings = normalizeRecommendationSettings(recommendations);
  const activeLurkLogins = lurks
    .map((lurk) => lurk?.login)
    .filter((login): login is string => Boolean(login));
  const lurkCapacity = getLurkCapacity(Boolean(hangout), activeLurkLogins.length);
  // Two active lurks still allow a hangout: Watch asks which lurk to replace first.
  const hangoutPicks = recommendStreamers(streamers, now, hangout?.login ?? null, recommendationSettings, {
    excludedLogins: activeLurkLogins,
  });
  const lurkPicks =
    lurkCapacity > 0
      ? recommendStreamers(streamers, now, hangout?.login ?? null, recommendationSettings, {
          kind: 'lurk',
          excludedLogins: activeLurkLogins,
        })
      : [];
  const emptyBase =
    total === 0
      ? 'Add streamers to get recommendations here.'
      : 'No good picks right now. Check back as streams go on.';
  const hangoutEmpty = emptyBase;
  const lurkEmpty =
    lurkCapacity === 0
      ? hangout
        ? 'You can lurk on only one other stream while you hang out. End your lurk to pick another.'
        : 'Both lurk slots are full. End one lurk to pick another.'
      : emptyBase.replace('recommendations', 'lurk recommendations');
  const visitRule = recommendationSettings.includeNeverVisited
    ? `not visited in ${recommendationSettings.minDays}+ days`
    : `last visited ${recommendationSettings.minDays}+ days ago`;
  const lurkRule = recommendationSettings.includeNeverVisited
    ? `not lurked on in ${recommendationSettings.minDays}+ days`
    : `last lurked on ${recommendationSettings.minDays}+ days ago`;

  if (!recommendationSettings.enabled) return null;
  const isLurk = tab === 'lurk';
  const activePicks = isLurk ? lurkPicks : hangoutPicks;
  const activeEmpty = isLurk ? lurkEmpty : hangoutEmpty;

  return (
    <section
      className={`rail-card rail-recommend-card${isLurk ? ' rail-lurk-recommend-card' : ''}`}
      data-kind={tab}
      aria-label={isLurk ? 'Recommended lurks' : 'Recommended hangouts'}
    >
      <header className="rail-card-head">
        <h2 className="rail-title">
          {isLurk ? <Moon size={14} aria-hidden="true" /> : <Sparkles size={14} aria-hidden="true" />}{' '}
          {isLurk ? 'Recommended lurks' : 'Recommended hangouts'}
        </h2>
        {activePicks.length > 0 && (
          <span className="rail-head-hint">{isLurk ? 'Click to lurk' : 'Click to watch'}</span>
        )}
      </header>

      <div className="rail-recommend-tabs" role="tablist" aria-label="Recommendation type">
        <button
          type="button"
          role="tab"
          id="recommend-hangout-tab"
          aria-selected={!isLurk}
          aria-controls="recommend-hangout-panel"
          className={`rail-recommend-tab${!isLurk ? ' is-active' : ''}`}
          onClick={() => setTab('hangout')}
        >
          <Sparkles size={13} aria-hidden="true" /> Hangouts
        </button>
        <button
          type="button"
          role="tab"
          id="recommend-lurk-tab"
          aria-selected={isLurk}
          aria-controls="recommend-lurk-panel"
          className={`rail-recommend-tab rail-recommend-tab-lurk${isLurk ? ' is-active' : ''}`}
          onClick={() => setTab('lurk')}
        >
          <Moon size={13} aria-hidden="true" /> Lurks
        </button>
      </div>

      {!isLurk ? (
        <div
          id="recommend-hangout-panel"
          className="rail-recommend-panel"
          role="tabpanel"
          aria-labelledby="recommend-hangout-tab"
        >
          {hangoutPicks.length > 0 ? (
            <ul className="rail-list">
              {hangoutPicks.map(({ streamer, liveMs }) => (
                <RecommendRow
                  key={streamer.login}
                  streamer={streamer}
                  liveMs={liveMs}
                  now={now}
                  kind="hangout"
                  onAction={onWatch}
                  onJump={onJump}
                />
              ))}
            </ul>
          ) : (
            <p className="rail-empty">{activeEmpty}</p>
          )}

          <p className="rail-footnote" title={recommendationRule(recommendationSettings, visitRule, 'hangout')}>
            <Sparkles size={12} aria-hidden="true" /> {recommendationSettings.minPercent}–
            {recommendationSettings.maxPercent}% of their usual stream length and{' '}
            {recommendationSettings.includeNeverVisited
              ? `not visited in ${recommendationSettings.minDays}+ days.`
              : `last visited ${recommendationSettings.minDays}+ days ago.`}
          </p>
        </div>
      ) : (
        <div
          id="recommend-lurk-panel"
          className="rail-recommend-panel"
          role="tabpanel"
          aria-labelledby="recommend-lurk-tab"
        >
          {lurkPicks.length > 0 ? (
            <ul className="rail-list">
              {lurkPicks.map(({ streamer, liveMs }) => (
                <RecommendRow
                  key={streamer.login}
                  streamer={streamer}
                  liveMs={liveMs}
                  now={now}
                  kind="lurk"
                  onAction={onLurk}
                  onJump={onJump}
                />
              ))}
            </ul>
          ) : (
            <p className="rail-empty">{activeEmpty}</p>
          )}

          <p className="rail-footnote" title={recommendationRule(recommendationSettings, lurkRule, 'lurk')}>
            <Moon size={12} aria-hidden="true" /> Uses last lurk time.{' '}
            {recommendationSettings.minPercent}–{recommendationSettings.maxPercent}% of their usual stream length and{' '}
            {recommendationSettings.includeNeverVisited
              ? `not lurked on in ${recommendationSettings.minDays}+ days.`
              : `last lurked on ${recommendationSettings.minDays}+ days ago.`}
          </p>
        </div>
      )}
    </section>
  );
}

function recommendationRule(
  settings: RecommendationSettings,
  visitRule: string,
  kind: 'hangout' | 'lurk',
): string {
  const subject = kind === 'lurk' ? 'Lurk picks use your last lurk time.' : 'Hangout picks use your last visit time.';
  return `${subject} Live for ${settings.minPercent}%–${settings.maxPercent}% of their average stream length, and ${visitRule}.`;
}

function HangoutLogModal({
  open,
  onClose,
  streamers,
}: {
  open: boolean;
  onClose: () => void;
  streamers: Streamer[];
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
  const eventLabel = (type: HistoryPayload['events'][number]['type']) =>
    type === 'hangout' ? 'Started a hangout' : type === 'lurk' ? 'Started a lurk' : 'Marked a visit';

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Hangout log"
      subtitle={`Hangouts, lurks and visits from the last ${retention} days.`}
    >
      {loading ? (
        <p className="log-empty">Opening your log…</p>
      ) : error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : events.length === 0 ? (
        <p className="log-empty">Nothing logged yet. Press Watch or Lurk, or mark a visit, and it will show up here.</p>
      ) : (
        <ul className="log-list">
          {events.map((event, index) => (
            <li key={`${event.at}-${event.login}-${event.type}-${index}`} className="log-row">
              <span
                className={`log-icon ${event.type === 'hangout' ? 'is-hangout' : event.type === 'lurk' ? 'is-lurk' : 'is-visit'}`}
                aria-hidden="true"
              >
                {event.type === 'hangout' ? (
                  <Clock3 size={15} />
                ) : event.type === 'lurk' ? (
                  <Moon size={15} />
                ) : (
                  <Heart size={15} />
                )}
              </span>
              <span className="log-text">
                <strong>{nameFor(event.login)}</strong>
                <small>{eventLabel(event.type)}</small>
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
  lurks,
  now,
  recommendations,
  showRecommendations,
  weeklyRecap,
  onWatch,
  onLurk,
  onJump,
  onResetStreak,
  onEditStreak,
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
  const recapText = `${weeklyRecap.hangouts} ${weeklyRecap.hangouts === 1 ? 'hangout' : 'hangouts'} this week · ${weeklyRecap.lurks} ${weeklyRecap.lurks === 1 ? 'lurk' : 'lurks'} · ${weeklyRecap.friendsVisited} ${weeklyRecap.friendsVisited === 1 ? 'friend' : 'friends'} visited.`;
  const [logOpen, setLogOpen] = useState(false);
  const [streaksOpen, setStreaksOpen] = useState(false);
  const nameFor = (login: string) => {
    const streamer = streamers.find((candidate) => candidate.login === login);
    return streamer ? streamerName(streamer) : `@${login}`;
  };
  const topFriend = weeklyRecap.topFriend ? nameFor(weeklyRecap.topFriend) : null;
  const newFriend = weeklyRecap.newFriend ? nameFor(weeklyRecap.newFriend) : null;
  const topStreak = rankedStreaks(streamers)[0] ?? null;
  const isCalendar = weeklyRecap.range === 'calendar';
  const recapNote = isCalendar ? 'Counts this calendar week (from Monday).' : 'Counts the last 7 days.';
  const recapWindowLabel = isCalendar ? 'this calendar week (from Monday)' : 'the last 7 days';
  const topFriendTitle = `Most visits in ${recapWindowLabel}. Each Watch press or Mark visited adds one visit. Ties go to the first username alphabetically.`;
  const newFriendTitle = `The friend whose first saved visit in ${recapWindowLabel} was earliest, not when you added them to your watchlist. Ties go to the first username alphabetically.`;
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
          lurks={lurks}
          now={now}
          recommendations={recommendations}
          onWatch={onWatch}
          onLurk={onLurk}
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
              <li className="rail-wrap-tip" title={topFriendTitle}>
                <Heart size={12} aria-hidden="true" />
                <span>
                  Top friend: <strong>{topFriend}</strong>
                </span>
              </li>
            )}
            {newFriend && (
              <li className="rail-wrap-tip" title={newFriendTitle}>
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
        <div className="rail-card-actions">
          <button type="button" className="rail-log-btn" onClick={() => setLogOpen(true)}>
            <History size={13} aria-hidden="true" /> Open hangout log
          </button>
          <button type="button" className="rail-streak-btn" onClick={() => setStreaksOpen(true)}>
            <Flame size={13} aria-hidden="true" /> Manage streaks
          </button>
        </div>
      </section>
    </aside>
    <HangoutLogModal open={logOpen} onClose={() => setLogOpen(false)} streamers={streamers} />
    <StreakManagerModal
      open={streaksOpen}
      onClose={() => setStreaksOpen(false)}
      streamers={streamers}
      onResetStreak={onResetStreak}
      onEditStreak={onEditStreak}
    />
    </>
  );
}
