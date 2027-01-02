import { useEffect, useState, type FormEvent } from 'react';
import { Flame } from 'lucide-react';
import { streamerName } from '../lib/format';
import { validateStreakCounts } from '../../shared/streaks.mjs';
import type { Streamer } from '../types';
import { Modal } from './Modal';

interface StreakManagerModalProps {
  open: boolean;
  onClose: () => void;
  streamers: Streamer[];
  onResetStreak: (login: string) => Promise<void>;
  onEditStreak: (login: string, current: number, best: number) => Promise<boolean>;
}

function compareStreaks(a: Streamer, b: Streamer): number {
  return (
    b.streamStreak - a.streamStreak ||
    b.streamStreakBest - a.streamStreakBest ||
    streamerName(a).localeCompare(streamerName(b))
  );
}

/** Friends with an active stream streak, highest current streak first. */
export function rankedStreaks(streamers: Streamer[]): Streamer[] {
  return streamers.filter((streamer) => streamer.streamStreak >= 1).sort(compareStreaks);
}

/** Every friend, active streaks first, then the best run and name. */
function sortedStreaks(streamers: Streamer[]): Streamer[] {
  return [...streamers].sort(compareStreaks);
}

function parseStreakCount(value: string): number {
  const trimmed = value.trim();
  return /^\d+$/.test(trimmed) ? Number(trimmed) : Number.NaN;
}

export function StreakManagerModal({
  open,
  onClose,
  streamers,
  onResetStreak,
  onEditStreak,
}: StreakManagerModalProps) {
  const [showAllStreaks, setShowAllStreaks] = useState(false);
  const [editingLogin, setEditingLogin] = useState<string | null>(null);
  const [draftCurrent, setDraftCurrent] = useState('');
  const [draftBest, setDraftBest] = useState('');
  const [savingStreak, setSavingStreak] = useState(false);
  const [editError, setEditError] = useState('');

  useEffect(() => {
    if (open) return;
    setShowAllStreaks(false);
    setEditingLogin(null);
    setSavingStreak(false);
    setEditError('');
  }, [open]);

  const activeStreaks = rankedStreaks(streamers);
  const visibleStreaks = showAllStreaks ? sortedStreaks(streamers) : activeStreaks;

  const startEditing = (streamer: Streamer) => {
    if (savingStreak) return;
    setEditingLogin(streamer.login);
    setDraftCurrent(String(streamer.streamStreak));
    setDraftBest(String(streamer.streamStreakBest));
    setEditError('');
  };

  const cancelEditing = () => {
    if (savingStreak) return;
    setEditingLogin(null);
    setEditError('');
  };

  const saveStreak = async (event: FormEvent<HTMLFormElement>, streamer: Streamer) => {
    event.preventDefault();
    if (savingStreak) return;
    const counts = validateStreakCounts(parseStreakCount(draftCurrent), parseStreakCount(draftBest));
    if ('error' in counts) {
      setEditError(counts.error);
      return;
    }
    const { current, best } = counts;
    if (current === streamer.streamStreak && best === streamer.streamStreakBest) {
      setEditingLogin(null);
      setEditError('');
      return;
    }
    setSavingStreak(true);
    setEditError('');
    const saved = await onEditStreak(streamer.login, current, best);
    setSavingStreak(false);
    if (saved) setEditingLogin(null);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Streak manager"
      subtitle="Edit current and best counts, or reset a streak. Changes can be undone."
    >
      {streamers.length === 0 ? (
        <p className="streak-empty">No friends yet. Add someone to your watchlist to track streaks.</p>
      ) : (
        <div className="streak-manager" aria-label="Stream streaks">
          <header className="streak-manager-head">
            <h3 className="streak-manager-title">
              <Flame size={13} aria-hidden="true" /> Stream streaks
            </h3>
            <button
              type="button"
              className="streak-show-all"
              onClick={() => {
                if (savingStreak) return;
                setShowAllStreaks((shown) => !shown);
                setEditingLogin(null);
                setEditError('');
              }}
              aria-pressed={showAllStreaks}
              disabled={savingStreak}
            >
              {showAllStreaks ? 'Active only' : 'Show all friends'}
            </button>
          </header>
          {visibleStreaks.length === 0 ? (
            <p className="streak-empty">No active streaks. Show all friends to edit a streak.</p>
          ) : (
            <ul className="streak-list">
              {visibleStreaks.map((streamer) => {
                const name = streamerName(streamer);
                const isEditing = editingLogin === streamer.login;
                return (
                  <li key={streamer.login} className={isEditing ? 'is-editing' : undefined}>
                    <div className="streak-main">
                      <strong>{name}</strong>
                      <span className="streak-summary">
                        {streamer.streamStreak > 0 ? (
                          <>
                            <Flame size={11} aria-hidden="true" /> {streamer.streamStreak}{' '}
                            {streamer.streamStreak === 1 ? 'stream' : 'streams'} in a row
                            {streamer.streamStreakBest > streamer.streamStreak
                              ? ` · best ${streamer.streamStreakBest}`
                              : ''}
                          </>
                        ) : streamer.streamStreakBest > 0 ? (
                          <>No current streak · best {streamer.streamStreakBest}</>
                        ) : (
                          <>No streak yet</>
                        )}
                      </span>
                      {!isEditing && (
                        <div className="streak-actions">
                          <button
                            type="button"
                            className="streak-edit"
                            onClick={() => startEditing(streamer)}
                            aria-label={`Edit streak for ${name}`}
                            title="Set the current and best streak counts."
                            disabled={savingStreak}
                          >
                            Edit
                          </button>
                          {streamer.streamStreak > 0 && (
                            <button
                              type="button"
                              className="streak-reset"
                              onClick={() => void onResetStreak(streamer.login)}
                              aria-label={`Reset streak for ${name}`}
                              title="Reset this streak to 0. The best streak stays."
                              disabled={savingStreak}
                            >
                              Reset
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                    {isEditing && (
                      <form
                        className="streak-form"
                        onSubmit={(event) => void saveStreak(event, streamer)}
                        onKeyDown={(event) => {
                          if (event.key === 'Escape') {
                            event.preventDefault();
                            event.stopPropagation();
                            cancelEditing();
                          }
                        }}
                      >
                        <label className="streak-field">
                          <span>Current</span>
                          <input
                            className="streak-input"
                            type="number"
                            min={0}
                            step={1}
                            value={draftCurrent}
                            onChange={(event) => setDraftCurrent(event.target.value)}
                            aria-label={`Current streak for ${name}`}
                            disabled={savingStreak}
                            autoFocus
                          />
                        </label>
                        <label className="streak-field">
                          <span>Best</span>
                          <input
                            className="streak-input"
                            type="number"
                            min={0}
                            step={1}
                            value={draftBest}
                            onChange={(event) => setDraftBest(event.target.value)}
                            aria-label={`Best streak for ${name}`}
                            disabled={savingStreak}
                          />
                        </label>
                        <div className="streak-form-actions">
                          <button type="submit" className="streak-save" disabled={savingStreak}>
                            {savingStreak ? 'Saving…' : 'Save'}
                          </button>
                          <button
                            type="button"
                            className="streak-cancel"
                            onClick={cancelEditing}
                            disabled={savingStreak}
                          >
                            Cancel
                          </button>
                        </div>
                        {editError && (
                          <p className="streak-error" role="alert">
                            {editError}
                          </p>
                        )}
                      </form>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          <p className="streak-note">
            Press Watch or Lurk while a friend is live to count that stream. A stream that ends without Watch or Lurk resets the streak.
            Reset sets a streak to 0 by hand and keeps the best run. Edit sets the current and best counts.
          </p>
        </div>
      )}
    </Modal>
  );
}
