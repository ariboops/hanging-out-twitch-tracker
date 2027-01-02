import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  ArrowUp,
  Check,
  Eye,
  Flame,
  Moon,
  Pencil,
  RefreshCw,
  Search,
  Sparkles,
  Star,
  Trash2,
  Tv,
  X,
} from 'lucide-react';
import { NICKNAME_MAX, normalizeNickname } from '../../shared/nickname.mjs';
import { applyAvatarFallback } from '../lib/avatars';
import {
  firstName,
  formatAverageStream,
  formatCount,
  formatDuration,
  formatExact,
  formatRelative,
  formatUsualStart,
  greetingFor,
  parseTime,
  predictStreamEnd,
  streamerName,
} from '../lib/format';
import type {
  AppMode,
  ColumnKey,
  Hangout,
  JumpRequest,
  LiveSyncState,
  LurkSlots,
  Streamer,
  ToastTone,
  User,
} from '../types';

interface WatchlistProps {
  user: User;
  streamers: Streamer[];
  hangout: Hangout | null;
  lurks: LurkSlots;
  now: number;
  mode: AppMode;
  syncing: boolean;
  liveSync: LiveSyncState | null;
  jumpRequest: JumpRequest | null;
  onSync: () => void;
  onWatch: (login: string) => Promise<void>;
  onLurk: (login: string) => Promise<void>;
  onVisit: (login: string) => Promise<void>;
  onToggleFavorite: (login: string, favorite: boolean) => Promise<void>;
  onSetNickname: (login: string, nickname: string) => Promise<boolean>;
  onRemove: (login: string) => Promise<void>;
  onOpenImport: () => void;
  pushToast: (message: string, tone?: ToastTone) => void;
}

type FilterTab = 'all' | 'live' | 'favorites';
type SortKey = 'live-first' | 'since-visit' | 'longest-live' | 'avg-desc' | 'name-asc' | 'recently-added';

interface ColumnDef {
  key: ColumnKey;
  label: string;
  min: number;
  max: number;
  tip?: string;
}

const COLUMN_DEFS: ColumnDef[] = [
  {
    key: 'streamer',
    label: 'Streamer & status',
    min: 190,
    max: 640,
    tip: 'Name, live status and details. Click a name to set a nickname.',
  },
  { key: 'live', label: 'Live for', min: 82, max: 240, tip: 'How long they have been live right now' },
  {
    key: 'average',
    label: 'Avg stream',
    min: 112,
    max: 260,
    tip: 'Average length of their streams and a likely end time when a live stream nears it',
  },
  {
    key: 'visited',
    label: 'Last hangout',
    min: 124,
    max: 260,
    tip: 'The last time you hung out with or visited this streamer',
  },
  { key: 'lurked', label: 'Last lurk', min: 96, max: 260, tip: 'The last time you lurked on this streamer' },
  { key: 'actions', label: 'Actions', min: 256, max: 380 },
];

const DEFAULT_WIDTHS: Record<ColumnKey, number> = {
  streamer: 210,
  live: 84,
  average: 118,
  visited: 128,
  lurked: 104,
  actions: 256,
};

const STORAGE_KEY = 'hanging-out:column-widths:v4';
const VIEW_STORAGE_KEY = 'hanging-out:watchlist-view:v1';

const FILTER_TABS: FilterTab[] = ['all', 'live', 'favorites'];

const SORT_OPTIONS: { value: SortKey; label: string }[] = [
  { value: 'live-first', label: 'Live first' },
  { value: 'since-visit', label: 'Longest since last visit' },
  { value: 'longest-live', label: 'Longest live right now' },
  { value: 'avg-desc', label: 'Longest average stream' },
  { value: 'name-asc', label: 'Name A–Z' },
  { value: 'recently-added', label: 'Recently added' },
];

interface WatchlistView {
  tab: FilterTab;
  sort: SortKey;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function loadWidths(): Record<ColumnKey, number> {
  const next = { ...DEFAULT_WIDTHS };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return next;
    const saved = JSON.parse(raw) as Partial<Record<ColumnKey, unknown>>;
    for (const def of COLUMN_DEFS) {
      const value = Number(saved[def.key]);
      if (Number.isFinite(value)) next[def.key] = clamp(Math.round(value), def.min, def.max);
    }
  } catch {
    // A broken preference should never block the watchlist.
  }
  return next;
}

function loadView(): WatchlistView {
  const fallback: WatchlistView = { tab: 'all', sort: 'live-first' };
  try {
    const raw = window.localStorage.getItem(VIEW_STORAGE_KEY);
    if (!raw) return fallback;
    const saved = JSON.parse(raw) as Partial<Record<keyof WatchlistView, unknown>> | null;
    if (!saved || typeof saved !== 'object') return fallback;
    const tab = FILTER_TABS.includes(saved.tab as FilterTab) ? (saved.tab as FilterTab) : fallback.tab;
    const sort = SORT_OPTIONS.some((option) => option.value === saved.sort)
      ? (saved.sort as SortKey)
      : fallback.sort;
    return { tab, sort };
  } catch {
    // A broken preference should never block the watchlist.
    return fallback;
  }
}

function compareStreamers(a: Streamer, b: Streamer, sort: SortKey): number {
  const byName = () => streamerName(a).localeCompare(streamerName(b), undefined, { sensitivity: 'base' });
  switch (sort) {
    case 'live-first': {
      if (a.isLive !== b.isLive) return a.isLive ? -1 : 1;
      return byName();
    }
    case 'since-visit': {
      const aTime = parseTime(a.lastVisitedAt);
      const bTime = parseTime(b.lastVisitedAt);
      if (aTime === null && bTime === null) return byName();
      if (aTime === null) return -1;
      if (bTime === null) return 1;
      return aTime - bTime || byName();
    }
    case 'longest-live': {
      if (a.isLive !== b.isLive) return a.isLive ? -1 : 1;
      if (a.isLive && b.isLive) {
        const aStart = parseTime(a.liveStartedAt) ?? Number.POSITIVE_INFINITY;
        const bStart = parseTime(b.liveStartedAt) ?? Number.POSITIVE_INFINITY;
        return aStart - bStart || byName();
      }
      return byName();
    }
    case 'avg-desc': {
      const aAvg = a.avgSeconds ?? -1;
      const bAvg = b.avgSeconds ?? -1;
      return bAvg - aAvg || byName();
    }
    case 'recently-added': {
      return (parseTime(b.addedAt) ?? 0) - (parseTime(a.addedAt) ?? 0) || byName();
    }
    case 'name-asc':
    default:
      return byName();
  }
}

export function Watchlist({
  user,
  streamers,
  hangout,
  lurks,
  now,
  mode,
  syncing,
  liveSync,
  jumpRequest,
  onSync,
  onWatch,
  onLurk,
  onVisit,
  onToggleFavorite,
  onSetNickname,
  onRemove,
  onOpenImport,
  pushToast,
}: WatchlistProps) {
  const [search, setSearch] = useState('');
  const [initialView] = useState<WatchlistView>(loadView);
  const [tab, setTab] = useState<FilterTab>(initialView.tab);
  const [sort, setSort] = useState<SortKey>(initialView.sort);
  const [widths, setWidths] = useState<Record<ColumnKey, number>>(loadWidths);
  const [showBackToTop, setShowBackToTop] = useState(false);
  const [highlightedLogin, setHighlightedLogin] = useState<string | null>(null);
  const [pendingJump, setPendingJump] = useState<JumpRequest | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const highlightTimerRef = useRef<number | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(widths));
    } catch {
      // Layout preferences are a nice-to-have. Ignore storage failures.
    }
  }, [widths]);

  useEffect(() => {
    try {
      window.localStorage.setItem(VIEW_STORAGE_KEY, JSON.stringify({ tab, sort }));
    } catch {
      // View preferences are a nice-to-have. Ignore storage failures.
    }
  }, [tab, sort]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
    setShowBackToTop(false);
  }, [search, tab, sort]);

  useEffect(() => {
    if (!jumpRequest) return;
    // A jump shows the full list, so an active search or tab cannot hide the target.
    setSearch('');
    setTab('all');
    setPendingJump(jumpRequest);
  }, [jumpRequest]);

  useEffect(() => {
    if (!pendingJump) return;
    const container = scrollRef.current;
    const row = container
      ? [...container.querySelectorAll<HTMLElement>('.streamer-row')].find(
          (candidate) => candidate.dataset.login === pendingJump.login,
        )
      : undefined;
    if (row && container) {
      const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const behavior: ScrollBehavior = reduceMotion ? 'auto' : 'smooth';
      const containerRect = container.getBoundingClientRect();
      const rowRect = row.getBoundingClientRect();
      const maxTop = Math.max(0, container.scrollHeight - container.clientHeight);
      // Scroll vertically only, so jumping never hides the Streamer column sideways.
      const desiredTop =
        container.scrollTop + (rowRect.top - containerRect.top) - (container.clientHeight - rowRect.height) / 2;
      const nextTop = Math.max(0, Math.min(maxTop, desiredTop));
      const rowTopAfterContainer = rowRect.top - (nextTop - container.scrollTop);
      // On stacked layouts the page scrolls too, so bring the row into the window as well.
      if (document.documentElement.scrollHeight > window.innerHeight + 1) {
        const desiredWindowTop =
          window.scrollY + rowTopAfterContainer - (window.innerHeight - rowRect.height) / 2;
        window.scrollTo({ top: Math.max(0, desiredWindowTop), behavior });
      }
      container.scrollTo({ top: nextTop, behavior });
      row.focus({ preventScroll: true });
      setHighlightedLogin(pendingJump.login);
      if (highlightTimerRef.current !== null) window.clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = window.setTimeout(() => {
        setHighlightedLogin(null);
        highlightTimerRef.current = null;
      }, 2400);
    } else {
      pushToast('That streamer is no longer in your watchlist.', 'info');
    }
    setPendingJump(null);
  }, [pendingJump, pushToast]);

  useEffect(
    () => () => {
      if (highlightTimerRef.current !== null) window.clearTimeout(highlightTimerRef.current);
    },
    [],
  );

  const liveCount = streamers.filter((streamer) => streamer.isLive).length;
  const favoriteCount = streamers.filter((streamer) => streamer.favorite).length;
  const total = streamers.length;
  const totalWidth = COLUMN_DEFS.reduce((sum, def) => sum + widths[def.key], 0);
  const customized = COLUMN_DEFS.some((def) => widths[def.key] !== DEFAULT_WIDTHS[def.key]);
  const gridStyle = {
    gridTemplateColumns: COLUMN_DEFS.map((def) => `${widths[def.key]}px`).join(' '),
    width: totalWidth,
    minWidth: '100%',
  } as CSSProperties;

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    let list: Streamer[];
    if (query) {
      // A search always looks through the whole list, including offline friends,
      // so nobody is hidden by the live/favorites tabs while you search.
      list = streamers.filter((streamer) =>
        [streamerName(streamer), streamer.displayName, streamer.login, streamer.gameName ?? '', streamer.liveTitle ?? '']
          .join(' ')
          .toLowerCase()
          .includes(query),
      );
    } else if (tab === 'live') {
      list = streamers.filter((streamer) => streamer.isLive);
    } else if (tab === 'favorites') {
      list = streamers.filter((streamer) => streamer.favorite);
    } else {
      list = streamers;
    }
    return [...list].sort((a, b) => compareStreamers(a, b, sort));
  }, [streamers, search, tab, sort]);

  const handleScroll = () => {
    setShowBackToTop((scrollRef.current?.scrollTop ?? 0) > 80);
  };

  const scrollToTop = () => {
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    scrollRef.current?.scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' });
  };

  const resetColumns = () => {
    setWidths({ ...DEFAULT_WIDTHS });
    pushToast('Columns are back to their default widths.', 'info');
  };

  const startResize = (event: ReactPointerEvent<HTMLDivElement>, key: ColumnKey) => {
    event.preventDefault();
    event.stopPropagation();
    const def = COLUMN_DEFS.find((column) => column.key === key);
    if (!def) return;
    const startX = event.clientX;
    const startWidth = widths[key];
    document.body.classList.add('is-resizing-column');

    const onMove = (moveEvent: PointerEvent) => {
      const next = clamp(Math.round(startWidth + moveEvent.clientX - startX), def.min, def.max);
      setWidths((previous) => (previous[key] === next ? previous : { ...previous, [key]: next }));
    };
    const stop = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
      document.body.classList.remove('is-resizing-column');
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
  };

  const handleResizeKey = (event: KeyboardEvent<HTMLDivElement>, key: ColumnKey) => {
    const def = COLUMN_DEFS.find((column) => column.key === key);
    if (!def) return;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      const delta = event.key === 'ArrowLeft' ? -12 : 12;
      setWidths((previous) => ({ ...previous, [key]: clamp(previous[key] + delta, def.min, def.max) }));
    } else if (event.key === 'Home') {
      event.preventDefault();
      setWidths((previous) => ({ ...previous, [key]: DEFAULT_WIDTHS[key] }));
    }
  };

  const todayLabel = new Date(now).toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });
  const subhead =
    total === 0
      ? 'Your watchlist is ready for its first streamer.'
      : liveCount > 0
        ? `${liveCount} of ${total} ${total === 1 ? 'friend is' : 'friends are'} live right now.`
        : `Everyone is quiet right now. ${total} ${total === 1 ? 'friend is' : 'friends are'} saved.`;

  const searching = search.trim().length > 0;
  const lastSyncMs = parseTime(liveSync?.lastSyncedAt);
  const syncFailed = Boolean(liveSync?.failed);
  const syncStale = !syncFailed && lastSyncMs !== null && now - lastSyncMs > 75_000;
  const lastSyncClock = lastSyncMs === null ? '' : new Date(lastSyncMs).toLocaleTimeString();
  const updatedLabel = syncFailed
    ? 'Couldn’t reach Twitch'
    : lastSyncMs === null
      ? 'Checking Twitch…'
      : `Updated ${formatRelative(liveSync?.lastSyncedAt, now).toLowerCase()}`;
  const syncTitle = syncFailed
    ? lastSyncClock
      ? `The last Twitch check did not work. Last successful check at ${lastSyncClock}. Hanging Out will try again automatically.`
      : 'The last Twitch check did not work. Check your internet connection and Twitch keys. Hanging Out will try again automatically.'
    : lastSyncMs === null
      ? 'Waiting for the first live check.'
      : `Last checked at ${lastSyncClock}. Hanging Out gets live changes as they happen, and also checks every 30 seconds.`;
  let emptyTitle = 'No favorites yet';
  let emptyText = 'Tap the star beside anyone in your list to add them to favorites.';
  let emptyAction: { label: string; run: () => void } = { label: 'Show all friends', run: () => setTab('all') };

  if (total === 0) {
    emptyTitle = 'Your watchlist is waiting';
    emptyText = 'Use Add Streamer on the left, or import your following list to bring everyone over at once.';
    emptyAction = { label: 'Import follows', run: onOpenImport };
  } else if (searching) {
    emptyTitle = `No one matches “${search.trim()}”`;
    emptyText = 'Search looks through your whole list, including offline friends. Try another name or clear the search.';
    emptyAction = { label: 'Clear search', run: () => setSearch('') };
  } else if (tab === 'live') {
    emptyTitle = 'Everyone is quiet right now';
    emptyText = 'No one on this list is live at the moment. Check back soon, or look through your whole list.';
  }

  return (
    <main className="workspace">
      <header className="topbar">
        <div className="topbar-copy">
          <p className="eyebrow">{todayLabel}</p>
          <h1>
            {greetingFor(new Date(now))}, {firstName(user.displayName)}
            <span className="title-spark" aria-hidden="true">
              ✦
            </span>
          </h1>
          <p className="subhead">{subhead}</p>
        </div>
        <div className="topbar-actions">
          {mode === 'demo' ? (
            <span
              className="mode-pill mode-demo"
              title="Demo data: add Twitch API keys for real live status and following-list import."
            >
              <Sparkles size={14} /> Demo data
            </span>
          ) : (
            <span
              className={`sync-pill ${syncFailed ? 'is-error' : syncStale ? 'is-stale' : ''}`}
              title={syncTitle}
            >
              <span className="sync-dot" aria-hidden="true" />
              {updatedLabel}
            </span>
          )}
          <button type="button" className="btn btn-quiet btn-refresh" onClick={onSync} disabled={syncing}>
            <RefreshCw size={16} className={syncing ? 'spin' : ''} />
            {syncing ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>
      </header>

      <section className="controls-row" aria-label="Search watchlist">
        <div className="search-field">
          <Search size={18} aria-hidden="true" />
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') setSearch('');
            }}
            placeholder="Search all friends, even offline ones…"
            aria-label="Search all watchlist members, including offline friends"
            autoComplete="off"
            spellCheck={false}
          />
          {search && (
            <button type="button" className="search-clear" onClick={() => setSearch('')} aria-label="Clear search">
              <X size={16} />
            </button>
          )}
        </div>
      </section>

      <section className="list-toolbar" aria-label="Watchlist controls">
        <div className="tabs" role="tablist" aria-label="Filter watchlist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'all'}
            className={`tab ${tab === 'all' && !searching ? 'is-active' : ''}`}
            onClick={() => {
              setTab('all');
              setSearch('');
            }}
          >
            All <span className="tab-count">{total}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'live'}
            className={`tab ${tab === 'live' && !searching ? 'is-active' : ''}`}
            onClick={() => {
              setTab('live');
              setSearch('');
            }}
          >
            <span className="tab-live-dot" aria-hidden="true" /> Live now <span className="tab-count">{liveCount}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'favorites'}
            className={`tab ${tab === 'favorites' && !searching ? 'is-active' : ''}`}
            onClick={() => {
              setTab('favorites');
              setSearch('');
            }}
          >
            <Star size={14} aria-hidden="true" /> Favorites <span className="tab-count">{favoriteCount}</span>
          </button>
        </div>
      </section>

      <div className="table-meta">
        <p>
          {searching ? (
            <>
              Searching all {total} {total === 1 ? 'friend' : 'friends'} for <strong>“{search.trim()}”</strong>
            </>
          ) : (
            <>
              Showing {filtered.length} of {total} {total === 1 ? 'friend' : 'friends'}
            </>
          )}
        </p>
        <div className="table-meta-right">
          {customized && (
            <button type="button" className="link-btn" onClick={resetColumns}>
              Reset columns
            </button>
          )}
          <label className="sort-label">
            <span>Sort by</span>
            <select value={sort} onChange={(event) => setSort(event.target.value as SortKey)} aria-label="Sort watchlist">
              {SORT_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      <section className="watchlist-card" aria-label="Watchlist">
        <div
          className="table-scroll"
          ref={scrollRef}
          onScroll={handleScroll}
          tabIndex={0}
          role="region"
          aria-label="Scrollable watchlist. The header stays in place while rows scroll."
        >
          <div className="table-inner" role="table" aria-label="Twitch watchlist">
            <div className="table-header" role="row" style={gridStyle}>
              {COLUMN_DEFS.map((def, index) => (
                <div key={def.key} className={`th th-${def.key}`} role="columnheader" title={def.tip}>
                  <span>{def.label}</span>
                  {index < COLUMN_DEFS.length - 1 && (
                    <div
                      className="col-resizer"
                      role="separator"
                      aria-orientation="vertical"
                      aria-label={`Resize ${def.label} column`}
                      aria-valuemin={def.min}
                      aria-valuemax={def.max}
                      aria-valuenow={widths[def.key]}
                      tabIndex={0}
                      title="Drag to resize. Double-click or press Home to reset."
                      onPointerDown={(event) => startResize(event, def.key)}
                      onDoubleClick={() => setWidths((previous) => ({ ...previous, [def.key]: DEFAULT_WIDTHS[def.key] }))}
                      onKeyDown={(event) => handleResizeKey(event, def.key)}
                    />
                  )}
                </div>
              ))}
            </div>

            {filtered.map((streamer) => (
              <StreamerRow
                key={streamer.login}
                streamer={streamer}
                now={now}
                gridStyle={gridStyle}
                isHangout={hangout?.login === streamer.login}
                lurkSlot={
                  lurks[0]?.login === streamer.login ? 1 : lurks[1]?.login === streamer.login ? 2 : null
                }
                isJumpTarget={highlightedLogin === streamer.login}
                onWatch={onWatch}
                onLurk={onLurk}
                onVisit={onVisit}
                onToggleFavorite={onToggleFavorite}
                onSetNickname={onSetNickname}
                onRemove={onRemove}
              />
            ))}

            {filtered.length === 0 && (
              <div className="empty-state" style={{ width: totalWidth, minWidth: '100%' }}>
                <span className="empty-icon" aria-hidden="true">
                  {total === 0 ? <Tv size={30} /> : <Search size={28} />}
                </span>
                <h3>{emptyTitle}</h3>
                <p>{emptyText}</p>
                <button type="button" className="btn btn-soft btn-small" onClick={emptyAction.run}>
                  {emptyAction.label}
                </button>
              </div>
            )}
          </div>
        </div>

        <button
          type="button"
          className={`back-to-top ${showBackToTop ? 'is-visible' : ''}`}
          onClick={scrollToTop}
          tabIndex={showBackToTop ? 0 : -1}
          aria-hidden={!showBackToTop}
          data-testid="back-to-top"
        >
          <ArrowUp size={16} /> Back to top
        </button>
      </section>
    </main>
  );
}

interface StreamerRowProps {
  streamer: Streamer;
  now: number;
  gridStyle: CSSProperties;
  isHangout: boolean;
  lurkSlot: 1 | 2 | null;
  isJumpTarget: boolean;
  onWatch: (login: string) => Promise<void>;
  onLurk: (login: string) => Promise<void>;
  onVisit: (login: string) => Promise<void>;
  onToggleFavorite: (login: string, favorite: boolean) => Promise<void>;
  onSetNickname: (login: string, nickname: string) => Promise<boolean>;
  onRemove: (login: string) => Promise<void>;
}

function StreamerRow({
  streamer,
  now,
  gridStyle,
  isHangout,
  lurkSlot,
  isJumpTarget,
  onWatch,
  onLurk,
  onVisit,
  onToggleFavorite,
  onSetNickname,
  onRemove,
}: StreamerRowProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const wasEditingRef = useRef(false);
  const label = streamerName(streamer);
  const liveStarted = parseTime(streamer.liveStartedAt);
  const liveFor = streamer.isLive && liveStarted !== null ? formatDuration(Math.max(0, now - liveStarted)) : '—';
  const average = formatAverageStream(streamer.avgSeconds, streamer.avgSamples);
  const usualStart = formatUsualStart(streamer.avgStartMinute, streamer.avgStartSamples);
  const endPrediction = predictStreamEnd(streamer, now);
  const averageTitle = [average.title, usualStart.label ? usualStart.title : null, endPrediction?.title]
    .filter((part): part is string => Boolean(part))
    .map((part) => (part.endsWith('.') ? part : `${part}.`))
    .join(' ');
  const statusDetail = streamer.isLive
    ? streamer.viewerCount > 0
      ? `${formatCount(streamer.viewerCount)} watching`
      : ''
    : 'Not streaming';
  const streamingCategory = streamer.isLive ? streamer.gameName || 'Streaming now' : null;
  const statusSummary = streamer.isLive ? [statusDetail, streamingCategory].filter(Boolean).join(' · ') : '';
  const statusTitle = streamer.isLive
    ? `${statusSummary}${streamer.liveTitle ? ` — ${streamer.liveTitle}` : ''}`
    : undefined;

  useEffect(() => {
    if (editing) {
      wasEditingRef.current = true;
      inputRef.current?.focus();
      inputRef.current?.select();
    } else if (wasEditingRef.current) {
      wasEditingRef.current = false;
      triggerRef.current?.focus();
    }
  }, [editing]);

  const startEditing = () => {
    setDraft(streamer.nickname ?? '');
    setEditing(true);
  };

  const cancelEditing = () => {
    if (saving) return;
    setDraft('');
    setEditing(false);
  };

  const saveNickname = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving) return;
    const next = normalizeNickname(draft);
    if (next === (streamer.nickname ?? '')) {
      setEditing(false);
      return;
    }
    setSaving(true);
    const saved = await onSetNickname(streamer.login, next);
    setSaving(false);
    if (saved) setEditing(false);
  };

  return (
    <div
      className={`streamer-row ${isHangout ? 'is-hangout' : ''} ${lurkSlot ? 'is-lurk' : ''} ${
        streamer.isLive ? '' : 'is-offline'
      } ${isJumpTarget ? 'is-jump-target' : ''}`}
      role="row"
      tabIndex={-1}
      style={gridStyle}
      data-login={streamer.login}
    >
      <div className="cell streamer-cell" role="cell">
        <div className={`avatar-ring ${streamer.isLive ? 'avatar-ring-live' : 'avatar-ring-idle'}`}>
          <img
            className="avatar-42"
            src={streamer.avatarUrl}
            alt=""
            loading="lazy"
            onError={(event) => applyAvatarFallback(event.currentTarget, streamer.displayName, streamer.login.length)}
          />
        </div>
        <div className="streamer-text">
          <div className="streamer-title">
            {editing ? (
              <form
                className="nickname-form"
                onSubmit={(event) => void saveNickname(event)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    event.preventDefault();
                    cancelEditing();
                  }
                }}
              >
                <input
                  ref={inputRef}
                  className="nickname-input"
                  type="text"
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  maxLength={NICKNAME_MAX}
                  placeholder={streamer.displayName}
                  aria-label={`Nickname for ${streamer.displayName}`}
                  title="Leave empty to use the Twitch name."
                  autoComplete="off"
                  spellCheck={false}
                  disabled={saving}
                />
                <button
                  type="submit"
                  className="nickname-action is-save"
                  aria-label="Save nickname"
                  title="Save nickname"
                  disabled={saving}
                >
                  <Check size={14} />
                </button>
                <button
                  type="button"
                  className="nickname-action"
                  aria-label="Cancel nickname edit"
                  title="Cancel"
                  disabled={saving}
                  onClick={cancelEditing}
                >
                  <X size={14} />
                </button>
              </form>
            ) : (
              <button
                ref={triggerRef}
                type="button"
                className="nickname-trigger"
                onClick={startEditing}
                aria-label={
                  streamer.nickname
                    ? `Edit nickname ${streamer.nickname} for ${streamer.displayName}`
                    : `Add a nickname for ${streamer.displayName}`
                }
                title={
                  streamer.nickname
                    ? `${streamer.nickname} (Twitch: ${streamer.displayName}). Click to edit nickname.`
                    : `${streamer.displayName}. Click to add a nickname.`
                }
              >
                <span className="streamer-name">{label}</span>
                <Pencil className="nickname-pencil" size={12} aria-hidden="true" />
              </button>
            )}
            {streamer.favorite && (
              <Star size={12} className="favorite-mark" fill="currentColor" aria-label="Favorite" />
            )}
          </div>
          <span className="streamer-login" title={`@${streamer.login}`}>
            @{streamer.login}
          </span>
          <div className="streamer-status" title={statusTitle}>
            {streamer.isLive ? (
              <span
                className="live-dot status-live-dot"
                role="img"
                aria-label="Live"
                title="Live now"
              />
            ) : (
              <span className="status-pill is-offline">Offline</span>
            )}
            {statusDetail && <span className="status-detail">{statusDetail}</span>}
          </div>
          {streamingCategory && (
            <span
              className="streamer-category"
              title={streamer.liveTitle ? `${streamingCategory} — ${streamer.liveTitle}` : streamingCategory}
            >
              {streamingCategory}
            </span>
          )}
        </div>
      </div>

      <div
        className="cell mono-cell"
        role="cell"
        title={streamer.isLive && liveStarted ? `Live since ${new Date(liveStarted).toLocaleString()}` : 'Not live right now'}
      >
        {liveFor}
      </div>

      <div className="cell mono-cell avg-cell" role="cell" title={averageTitle}>
        <span className="avg-value">{average.label ?? <span className="cell-muted">No data yet</span>}</span>
        {usualStart.label && <span className="cell-hint">{usualStart.label}</span>}
        {endPrediction && (
          <span className="cell-hint end-soon-hint" title={endPrediction.title}>
            {endPrediction.shortLabel}
          </span>
        )}
      </div>

      <div className="cell visited-cell" role="cell" title={formatExact(streamer.lastVisitedAt)}>
        {streamer.lastVisitedAt ? (
          formatRelative(streamer.lastVisitedAt, now)
        ) : (
          <span className="visited-never">Never</span>
        )}
        {streamer.streamStreak >= 1 && (
          <span
            className="visit-streak"
            aria-label={`${streamer.streamStreak}-stream watch streak`}
            title={`Watched ${streamer.streamStreak} live ${streamer.streamStreak === 1 ? 'stream' : 'streams'} in a row${
              streamer.streamStreakBest > streamer.streamStreak ? ` · best ${streamer.streamStreakBest}` : ''
            }`}
          >
            <Flame size={11} aria-hidden="true" />
            <span>{streamer.streamStreak}</span>
          </span>
        )}
      </div>

      <div className="cell visited-cell lurked-cell" role="cell" title={streamer.lastLurkedAt ? `Last lurked ${formatExact(streamer.lastLurkedAt)}` : 'Not lurked yet'}>
        {streamer.lastLurkedAt ? (
          formatRelative(streamer.lastLurkedAt, now)
        ) : (
          <span className="visited-never">Never</span>
        )}
      </div>

      <div className="cell actions-cell" role="cell">
        <button
          type="button"
          className={`btn-watch ${isHangout ? 'is-watching' : ''}`}
          onClick={() => void onWatch(streamer.login)}
          aria-pressed={isHangout}
          title="Watch, mark visited, and copy your hangout statement"
        >
          {isHangout ? (
            <>
              <span className="watch-pulse" aria-hidden="true" /> Watching
            </>
          ) : (
            <>
              <Eye size={16} /> Watch
            </>
          )}
        </button>
        <button
          type="button"
          className={`icon-btn row-action lurk-action ${lurkSlot ? 'is-lurking' : ''}`}
          onClick={() => void onLurk(streamer.login)}
          aria-label={lurkSlot ? `${label} is in Lurk ${lurkSlot}` : `Lurk on ${label}`}
          aria-pressed={Boolean(lurkSlot)}
          title={
            lurkSlot
              ? `Lurking in Lurk ${lurkSlot}. Click to copy your lurk statement again.`
              : 'Lurk without starting a hangout'
          }
        >
          <Moon size={16} />
        </button>
        <button
          type="button"
          className={`icon-btn row-action ${streamer.favorite ? 'is-favorite' : ''}`}
          onClick={() => void onToggleFavorite(streamer.login, !streamer.favorite)}
          aria-label={streamer.favorite ? `Remove ${label} from favorites` : `Add ${label} to favorites`}
          aria-pressed={streamer.favorite}
          title={streamer.favorite ? 'Remove from favorites' : 'Add to favorites'}
        >
          <Star size={17} fill={streamer.favorite ? 'currentColor' : 'none'} />
        </button>
        <button
          type="button"
          className="icon-btn row-action"
          onClick={() => void onVisit(streamer.login)}
          aria-label={`Mark ${label} as visited`}
          title="Mark visited (without changing your hangout)"
        >
          <Check size={18} />
        </button>
        <button
          type="button"
          className="icon-btn row-action row-action-danger"
          onClick={() => void onRemove(streamer.login)}
          aria-label={`Remove ${label} from your watchlist`}
          title="Remove from watchlist"
        >
          <Trash2 size={17} />
        </button>
      </div>
    </div>
  );
}
