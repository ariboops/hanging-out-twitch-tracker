import { useEffect, useState, type FormEvent } from 'react';
import {
  BarChart3,
  Bell,
  BellOff,
  Check,
  Clock3,
  Copy,
  Download,
  ExternalLink,
  Hourglass,
  LogOut,
  Plus,
  Settings,
  Square,
  Star,
  Undo2,
  WifiOff,
} from 'lucide-react';
import { applyAvatarFallback } from '../lib/avatars';
import {
  alertModeLabel,
  formatAverageStream,
  formatClock,
  formatDuration,
  formatUsualStart,
  parseTime,
  predictStreamEnd,
  streamerName,
} from '../lib/format';
import type { Streamer, User } from '../types';
import { Logo } from './Logo';

interface SidebarProps {
  user: User;
  hangout: { login: string; startedAt: string } | null;
  streamer: Streamer | null;
  now: number;
  undoLabel: string | null;
  undoing: boolean;
  onCopy: () => Promise<boolean>;
  onEndHangout: () => Promise<void>;
  onAddStreamer: (channel: string) => Promise<boolean>;
  onOpenImport: () => void;
  onUndo: () => Promise<void>;
  onOpenSettings: () => void;
  onLogout: () => Promise<void>;
}

export function Sidebar({
  user,
  hangout,
  streamer,
  now,
  undoLabel,
  undoing,
  onCopy,
  onEndHangout,
  onAddStreamer,
  onOpenImport,
  onUndo,
  onOpenSettings,
  onLogout,
}: SidebarProps) {
  const [copied, setCopied] = useState(false);
  const [ending, setEnding] = useState(false);
  const [addValue, setAddValue] = useState('');
  const [adding, setAdding] = useState(false);

  const statement = hangout ? `currently hanging out at https://twitch.tv/${hangout.login}` : '';
  const startedAt = parseTime(hangout?.startedAt);
  const elapsed = startedAt === null ? 0 : Math.max(0, now - startedAt);
  const averageStream = formatAverageStream(streamer?.avgSeconds, streamer?.avgSamples ?? 0);
  const usualStart = formatUsualStart(streamer?.avgStartMinute, streamer?.avgStartSamples ?? 0);
  const endPrediction = streamer ? predictStreamEnd(streamer, now) : null;

  useEffect(() => {
    setCopied(false);
  }, [statement]);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1800);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const handleCopy = async () => {
    const ok = await onCopy();
    if (ok) setCopied(true);
  };

  const handleEnd = async () => {
    setEnding(true);
    try {
      await onEndHangout();
    } finally {
      setEnding(false);
    }
  };

  const handleAdd = async (event: FormEvent) => {
    event.preventDefault();
    const channel = addValue.trim();
    if (!channel || adding) return;
    setAdding(true);
    try {
      if (await onAddStreamer(channel)) setAddValue('');
    } finally {
      setAdding(false);
    }
  };

  const AlertIcon = user.alertMode === 'off' ? BellOff : user.alertMode === 'all' ? Bell : Star;

  return (
    <aside className="sidebar">
      <div className="sidebar-glow" aria-hidden="true" />
      <div className="sidebar-top">
        <Logo light />
      </div>

      <div className="sidebar-scroll">
        <section className="sidebar-actions" aria-label="Watchlist actions">
          <div className="side-eyebrow">
            <span>Quick actions</span>
          </div>
          <form className="side-add-form" onSubmit={handleAdd}>
            <label htmlFor="sidebar-add-channel" className="sr-only">
              Add streamer
            </label>
            <input
              id="sidebar-add-channel"
              type="text"
              value={addValue}
              onChange={(event) => setAddValue(event.target.value)}
              placeholder="Add a channel name or link"
              autoComplete="off"
              spellCheck={false}
              maxLength={200}
              disabled={adding}
            />
            <button type="submit" className="btn btn-primary side-add-btn" disabled={adding || !addValue.trim()}>
              <Plus size={16} /> {adding ? 'Adding…' : 'Add Streamer'}
            </button>
          </form>
          <button type="button" className="side-action-btn" onClick={onOpenImport}>
            <Download size={16} />
            <span>Import</span>
          </button>
          <button
            type="button"
            className={`side-action-btn side-undo-btn ${undoLabel ? 'is-ready' : ''}`}
            onClick={() => void onUndo()}
            disabled={!undoLabel || undoing}
            title={undoLabel ? `Undo: ${undoLabel}` : 'Nothing to undo yet'}
          >
            <Undo2 size={16} className={undoing ? 'spin' : ''} />
            <span className="side-undo-text">
              <span>{undoing ? 'Undoing…' : 'Undo'}</span>
              <small>{undoLabel || 'Nothing to undo'}</small>
            </span>
          </button>
          <p className="side-undo-note">Undo steps are not saved. They reset when you quit Hanging Out.</p>
        </section>

        <section className="hangout-section" aria-label="Current hangout">
          <div className="side-eyebrow">
            <span>Current hangout</span>
            {hangout && <span className="side-eyebrow-dot" />}
          </div>

          {hangout && statement ? (
            <div className="hangout-card">
              <div className="hangout-person">
                <div className={`avatar-ring ${streamer?.isLive ? 'avatar-ring-live' : 'avatar-ring-idle'}`}>
                  {streamer ? (
                    <img
                      src={streamer.avatarUrl}
                      alt=""
                      className="avatar-48"
                      onError={(event) =>
                        applyAvatarFallback(event.currentTarget, streamer.displayName, streamer.login.length)
                      }
                    />
                  ) : (
                    <span className="avatar-fallback">?</span>
                  )}
                </div>
                <div className="hangout-person-text">
                  <strong>{streamer ? streamerName(streamer) : hangout.login}</strong>
                  <span>@{hangout.login}</span>
                </div>
                {streamer &&
                  (streamer.isLive ? (
                    <span
                      className="live-dot hangout-live-dot"
                      role="img"
                      aria-label="Live"
                      title="Live now"
                    />
                  ) : (
                    <span className="mini-status is-offline">
                      <WifiOff size={12} /> Offline
                    </span>
                  ))}
              </div>

              <div className="hangout-timer-block">
                <span className="hangout-timer-label">
                  <Clock3 size={14} /> Hanging out for
                </span>
                <span className="hangout-timer" role="timer" aria-label={`Hanging out for ${formatClock(elapsed)}`}>
                  {formatClock(elapsed)}
                </span>
                {streamer?.isLive && streamer.liveStartedAt && (
                  <span className="hangout-subtime">
                    Stream has been live for {formatDuration(Math.max(0, now - (parseTime(streamer.liveStartedAt) ?? now)))}
                  </span>
                )}
                <div className="hangout-avg" title={averageStream.title}>
                  <span className="hangout-avg-label">
                    <BarChart3 size={13} aria-hidden="true" /> Avg stream
                  </span>
                  {averageStream.label ? (
                    <strong className="hangout-avg-value">{averageStream.label}</strong>
                  ) : (
                    <span className="hangout-avg-empty">No data yet</span>
                  )}
                </div>
                {usualStart.label && (
                  <div className="hangout-avg hangout-start" title={usualStart.title}>
                    <span className="hangout-avg-label">
                      <Clock3 size={13} aria-hidden="true" /> Usual start
                    </span>
                    <strong className="hangout-avg-value hangout-start-value">{usualStart.label}</strong>
                  </div>
                )}
                {endPrediction && (
                  <div className="hangout-avg hangout-end-soon" title={endPrediction.title}>
                    <span className="hangout-avg-label">
                      <Hourglass size={13} aria-hidden="true" /> Likely end
                    </span>
                    <strong className="hangout-avg-value hangout-end-value">{endPrediction.valueLabel}</strong>
                  </div>
                )}
              </div>

              <div className="statement-block">
                <span className="statement-label">Copyable statement</span>
                <div className="statement-box">
                  <code>{statement}</code>
                  <button
                    type="button"
                    className={`copy-btn ${copied ? 'is-copied' : ''}`}
                    onClick={handleCopy}
                    aria-label="Copy hangout statement"
                    title="Copy statement"
                  >
                    {copied ? <Check size={16} /> : <Copy size={16} />}
                    <span>{copied ? 'Copied!' : 'Copy'}</span>
                  </button>
                </div>
              </div>

              <div className="hangout-actions">
                <a
                  className="btn btn-glass"
                  href={`https://twitch.tv/${hangout.login}`}
                  target="_blank"
                  rel="noreferrer noopener"
                >
                  <ExternalLink size={15} /> Open Twitch
                </a>
                <button type="button" className="btn btn-ghost-light" onClick={handleEnd} disabled={ending}>
                  <Square size={13} fill="currentColor" /> {ending ? 'Ending…' : 'End'}
                </button>
              </div>
            </div>
          ) : (
            <div className="hangout-empty">
              <span className="hangout-empty-icon" aria-hidden="true">
                <Clock3 size={22} />
              </span>
              <strong>No hangout yet</strong>
              <p>Press “Watch” on anyone in your list. We will mark them visited, copy your statement, and start a timer here.</p>
            </div>
          )}
        </section>

        {hangout && (
          <p className="sidebar-tip">
            <span aria-hidden="true">✦</span> Pressing Watch again marks a fresh visit. The timer keeps going while you stay.
          </p>
        )}
      </div>

      <section className="account-card" aria-label="Your account">
        <div className="account-person">
          <div className="avatar-ring avatar-ring-account">
            <img src={user.avatarUrl} alt="" className="avatar-44" />
          </div>
          <div className="account-text">
            <strong title={user.displayName}>{user.displayName}</strong>
            <span>@{user.username}</span>
            <span className="account-alert">
              <AlertIcon size={12} /> {alertModeLabel(user.alertMode)}
            </span>
          </div>
        </div>
        <div className="account-actions">
          <button type="button" className="account-action" onClick={onOpenSettings} aria-label="Settings" title="Settings and alerts">
            <Settings size={15} />
            <span>Settings</span>
          </button>
          <button type="button" className="account-action account-action-logout" onClick={onLogout} aria-label="Log out" title="Log out">
            <LogOut size={15} />
            <span>Log out</span>
          </button>
        </div>
      </section>
    </aside>
  );
}
