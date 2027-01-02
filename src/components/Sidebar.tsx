import { useEffect, useRef, useState, type FormEvent } from 'react';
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
  Moon,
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
import type { LurkSlotNumber, LurkSlots, Meta, Streamer, User } from '../types';
import { Logo } from './Logo';
import { TwitchKeyCheck } from './TwitchKeyCheck';

interface SidebarProps {
  meta: Meta;
  user: User;
  hangout: { login: string; startedAt: string } | null;
  streamer: Streamer | null;
  streamers: Streamer[];
  lurks: LurkSlots;
  now: number;
  undoLabel: string | null;
  undoing: boolean;
  onCopy: () => Promise<boolean>;
  onCopyLurk: (login: string) => Promise<boolean>;
  onEndHangout: () => Promise<void>;
  onEndLurk: (slot: LurkSlotNumber) => Promise<void>;
  onAddStreamer: (channel: string) => Promise<boolean>;
  onOpenImport: () => void;
  onUndo: () => Promise<void>;
  onOpenSettings: () => void;
  onLogout: () => Promise<void>;
}

type HangoutPanelTab = 'hangout' | 'lurk';

export function Sidebar({
  meta,
  user,
  hangout,
  streamer,
  streamers,
  lurks,
  now,
  undoLabel,
  undoing,
  onCopy,
  onCopyLurk,
  onEndHangout,
  onEndLurk,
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
  const [copiedLurk, setCopiedLurk] = useState<LurkSlotNumber | null>(null);
  const [endingLurk, setEndingLurk] = useState<LurkSlotNumber | null>(null);
  const copiedLurkTimerRef = useRef<number | null>(null);
  const sidebarScrollRef = useRef<HTMLDivElement>(null);
  const hangoutSectionRef = useRef<HTMLElement>(null);
  const didMountScrollRef = useRef(false);
  const activeLurkCount = lurks.filter(Boolean).length;
  const [panelTab, setPanelTab] = useState<HangoutPanelTab>(() =>
    !hangout && lurks.some(Boolean) ? 'lurk' : 'hangout',
  );

  const prevLurkCountRef = useRef(activeLurkCount);
  useEffect(() => {
    if (activeLurkCount > prevLurkCountRef.current) setPanelTab('lurk');
    prevLurkCountRef.current = activeLurkCount;
  }, [activeLurkCount]);

  const prevHangoutLoginRef = useRef(hangout?.login ?? null);
  useEffect(() => {
    const login = hangout?.login ?? null;
    if (login && login !== prevHangoutLoginRef.current) setPanelTab('hangout');
    prevHangoutLoginRef.current = login;
  }, [hangout?.login]);

  // Keep the Current hangout panel in view when its tab or lurk count changes on a scrolling sidebar.
  useEffect(() => {
    if (!didMountScrollRef.current) {
      didMountScrollRef.current = true;
      return;
    }
    const scroller = sidebarScrollRef.current;
    const section = hangoutSectionRef.current;
    if (!scroller || !section || scroller.scrollHeight <= scroller.clientHeight) return;
    const scrollerRect = scroller.getBoundingClientRect();
    const sectionRect = section.getBoundingClientRect();
    const bottomOverflow = sectionRect.bottom - scrollerRect.bottom;
    if (bottomOverflow > 0) {
      scroller.scrollTop = Math.min(scroller.scrollHeight - scroller.clientHeight, scroller.scrollTop + bottomOverflow + 8);
      return;
    }
    const topOverflow = scrollerRect.top - sectionRect.top;
    if (topOverflow > 0) {
      scroller.scrollTop = Math.max(0, scroller.scrollTop - topOverflow - 8);
    }
  }, [panelTab, activeLurkCount, hangout?.login]);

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

  useEffect(() => {
    if (copiedLurk === null) return;
    if (copiedLurkTimerRef.current !== null) window.clearTimeout(copiedLurkTimerRef.current);
    copiedLurkTimerRef.current = window.setTimeout(() => {
      setCopiedLurk(null);
      copiedLurkTimerRef.current = null;
    }, 1800);
    return () => {
      if (copiedLurkTimerRef.current !== null) {
        window.clearTimeout(copiedLurkTimerRef.current);
        copiedLurkTimerRef.current = null;
      }
    };
  }, [copiedLurk]);

  useEffect(() => {
    setCopiedLurk(null);
  }, [lurks[0]?.login, lurks[1]?.login]);

  const handleCopy = async () => {
    const ok = await onCopy();
    if (ok) setCopied(true);
  };

  const handleCopyLurk = async (slot: LurkSlotNumber, login: string) => {
    const ok = await onCopyLurk(login);
    if (ok) setCopiedLurk(slot);
  };

  const handleEnd = async () => {
    setEnding(true);
    try {
      await onEndHangout();
    } finally {
      setEnding(false);
    }
  };

  const handleEndLurk = async (slot: LurkSlotNumber) => {
    setEndingLurk(slot);
    try {
      await onEndLurk(slot);
    } finally {
      setEndingLurk(null);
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
  const lurkEmptyText =
    hangout && activeLurkCount >= 1
      ? 'While you hang out, only one lurk can run. End the active lurk to use this box.'
      : 'Press Lurk on a friend in your list to start a lurk here.';

  return (
    <aside className="sidebar">
      <div className="sidebar-glow" aria-hidden="true" />
      <div className="sidebar-top">
        <Logo light />
      </div>

      <div className="sidebar-scroll" ref={sidebarScrollRef}>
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

        <TwitchKeyCheck meta={meta} />

        <section className="hangout-section" ref={hangoutSectionRef} aria-label="Current hangout and lurks">
          <div className="side-eyebrow">
            <span>Current hangout</span>
            {(hangout || activeLurkCount > 0) && <span className="side-eyebrow-dot" />}
          </div>

          <div className="hangout-tabs" role="tablist" aria-label="Current hangout and lurks">
            <button
              type="button"
              role="tab"
              id="hangout-tab"
              aria-selected={panelTab === 'hangout'}
              aria-controls="hangout-panel"
              className={`hangout-tab ${panelTab === 'hangout' ? 'is-active' : ''}`}
              onClick={() => setPanelTab('hangout')}
            >
              Hangout
              {hangout && <span className="hangout-tab-dot" aria-hidden="true" />}
            </button>
            <button
              type="button"
              role="tab"
              id="lurk-tab"
              aria-selected={panelTab === 'lurk'}
              aria-controls="lurk-panel"
              className={`hangout-tab ${panelTab === 'lurk' ? 'is-active' : ''}`}
              onClick={() => setPanelTab('lurk')}
            >
              <Moon size={13} aria-hidden="true" /> Lurk
              {activeLurkCount > 0 && <span className="hangout-tab-count">{activeLurkCount}</span>}
            </button>
          </div>

          {panelTab === 'hangout' ? (
            <div id="hangout-panel" className="hangout-panel" role="tabpanel" aria-labelledby="hangout-tab">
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
                        Stream has been live for{' '}
                        {formatDuration(Math.max(0, now - (parseTime(streamer.liveStartedAt) ?? now)))}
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
            </div>
          ) : (
            <div id="lurk-panel" className="lurk-panel" role="tabpanel" aria-labelledby="lurk-tab">
              {lurks.map((lurk, index) => {
                const slot = (index + 1) as LurkSlotNumber;
                const slotStreamer = lurk
                  ? streamers.find((candidate) => candidate.login === lurk.login) ??
                    (streamer?.login === lurk.login ? streamer : null)
                  : null;
                const lurkStarted = parseTime(lurk?.startedAt);
                const lurkElapsed = lurkStarted === null ? 0 : Math.max(0, now - lurkStarted);
                const lurkStatement = lurk ? `currently lurking at https://twitch.tv/${lurk.login}` : '';
                const slotName = slotStreamer ? streamerName(slotStreamer) : lurk?.login ?? '';
                return (
                  <div
                    key={slot}
                    className={`lurk-box ${lurk ? 'is-active' : 'is-empty'}`}
                    data-slot={slot}
                  >
                    <div className="lurk-box-head">
                      <span className="lurk-box-label">
                        <Moon size={12} aria-hidden="true" /> Lurk {slot}
                      </span>
                      {lurk && (
                        <button
                          type="button"
                          className="lurk-end-btn"
                          onClick={() => void handleEndLurk(slot)}
                          disabled={endingLurk === slot}
                          aria-label={`End Lurk ${slot}`}
                          title={`End Lurk ${slot}`}
                        >
                          {endingLurk === slot ? 'Ending…' : 'End'}
                        </button>
                      )}
                    </div>
                    {lurk ? (
                      <>
                        <div className="lurk-person">
                          <span
                            className={`avatar-ring ${slotStreamer?.isLive ? 'avatar-ring-live' : 'avatar-ring-idle'}`}
                          >
                            {slotStreamer ? (
                              <img
                                src={slotStreamer.avatarUrl}
                                alt=""
                                className="avatar-32"
                                onError={(event) =>
                                  applyAvatarFallback(
                                    event.currentTarget,
                                    slotStreamer.displayName,
                                    slotStreamer.login.length,
                                  )
                                }
                              />
                            ) : (
                              <span className="avatar-fallback">?</span>
                            )}
                          </span>
                          <span className="lurk-person-text">
                            <strong>{slotName}</strong>
                            <small>@{lurk.login}</small>
                          </span>
                          {slotStreamer &&
                            (slotStreamer.isLive ? (
                              <span
                                className="live-dot lurk-live-dot"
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
                        <div className="lurk-timer-row">
                          <span
                            className="lurk-timer"
                            role="timer"
                            aria-label={`Lurking for ${formatClock(lurkElapsed)}`}
                          >
                            {formatClock(lurkElapsed)}
                          </span>
                          <button
                            type="button"
                            className={`lurk-copy-btn ${copiedLurk === slot ? 'is-copied' : ''}`}
                            onClick={() => void handleCopyLurk(slot, lurk.login)}
                            aria-label={`Copy lurk statement for ${slotName}`}
                            title="Copy lurk statement"
                          >
                            {copiedLurk === slot ? <Check size={14} /> : <Copy size={14} />}
                            <span>{copiedLurk === slot ? 'Copied!' : 'Copy'}</span>
                          </button>
                        </div>
                        <code className="lurk-statement" title={lurkStatement}>
                          {lurkStatement}
                        </code>
                      </>
                    ) : (
                      <p className="lurk-empty-text">{lurkEmptyText}</p>
                    )}
                  </div>
                );
              })}
              <p className="lurk-rule-note">
                {hangout
                  ? 'While you hang out, you can lurk on one other stream.'
                  : activeLurkCount === 2
                    ? 'Both lurk slots are busy. Watch a friend to choose which lurk to replace.'
                    : 'You can run two lurks when you are not hanging out.'}
              </p>
            </div>
          )}
        </section>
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
