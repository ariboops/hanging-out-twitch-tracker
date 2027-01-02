import { useCallback, useEffect, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react';
import { AlertCircle, Check, Heart, Info, LoaderCircle, Radio, X } from 'lucide-react';
import {
  LEFT_COLUMN_WIDTH,
  NARROW_RAIL_QUERY,
  RIGHT_COLUMN_WIDTH,
  SIDE_COLUMN_STORAGE_KEY,
  computeSideLayout,
  normalizeSidePrefs,
} from '../shared/layout.mjs';
import type { SideColumnPrefs } from '../shared/layout.mjs';
import { THEME_CACHE_KEY, SYSTEM_THEME, normalizeTheme, resolveTheme } from '../shared/themes.mjs';
import type { ThemeId } from '../shared/themes.mjs';
import { normalizeRecommendationSettings } from '../shared/recommend-settings.mjs';
import { lurkSlotsForHangout, normalizeLurks } from '../shared/lurks.mjs';
import { ApiError, api, errorMessage } from './api';
import { copyToClipboard } from './lib/clipboard';
import { streamerName } from './lib/format';
import { applyTheme, readCachedTheme, usePrefersDarkScheme } from './lib/theme';
import { useMediaQuery } from './lib/useMediaQuery';
import { AuthScreen } from './components/AuthScreen';
import { ImportModal } from './components/ImportModal';
import { Logo } from './components/Logo';
import { RecommendCard, RightRail } from './components/RightRail';
import { ReplaceLurkModal } from './components/ReplaceLurkModal';
import { SettingsModal } from './components/SettingsModal';
import { Sidebar } from './components/Sidebar';
import { Watchlist } from './components/Watchlist';
import type {
  Hangout,
  HangoutEndResult,
  JumpRequest,
  LiveSyncState,
  LurkEndResult,
  LurkResult,
  LurkSlotNumber,
  LurkSlots,
  Meta,
  Streamer,
  StreamerResult,
  ToastItem,
  ToastTone,
  UndoResult,
  UndoState,
  User,
  VisitResult,
  WatchResult,
  WatchlistPayload,
  WeeklyRecap,
} from './types';

const POLL_INTERVAL_MS = 30_000;
const EMPTY_RECAP: WeeklyRecap = { hangouts: 0, lurks: 0, friendsVisited: 0 };

const SIDE_COLUMN_SPECS = { left: LEFT_COLUMN_WIDTH, right: RIGHT_COLUMN_WIDTH } as const;
type SideColumnKey = keyof typeof SIDE_COLUMN_SPECS;

function loadSidePrefs(): SideColumnPrefs {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(SIDE_COLUMN_STORAGE_KEY);
    return raw ? normalizeSidePrefs(JSON.parse(raw)) : {};
  } catch {
    // A broken preference should never block the layout.
    return {};
  }
}

function showDesktopNotification(streamer: Streamer) {
  if (typeof window === 'undefined') return;
  const title = `${streamerName(streamer)} is live on Twitch`;
  const body = streamer.liveTitle
    ? `${streamer.liveTitle}${streamer.gameName ? ` · ${streamer.gameName}` : ''}`
    : streamer.gameName || 'Come hang out!';
  // The desktop app sends alerts from its main process so they still arrive while hidden in the tray.
  if (window.desktop?.notify) {
    window.desktop.notify({ title, body });
    return;
  }
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  const tag = `hanging-out-live-${streamer.login}`;
  const attachClick = (notification: Notification) => {
    notification.onclick = () => {
      window.focus();
      notification.close();
    };
  };
  try {
    attachClick(new Notification(title, { body, icon: streamer.avatarUrl, tag }));
  } catch {
    // Some browsers reject data-URL icons. Try a plain notification before giving up.
    try {
      attachClick(new Notification(title, { body, tag }));
    } catch {
      // The in-app alert still shows when desktop notifications are unavailable.
    }
  }
}

export default function App() {
  const [meta, setMeta] = useState<Meta | null>(null);
  const [booting, setBooting] = useState(true);
  const [bootError, setBootError] = useState('');
  const [user, setUser] = useState<User | null>(null);
  const [streamers, setStreamers] = useState<Streamer[]>([]);
  const [hangout, setHangout] = useState<Hangout | null>(null);
  const [lurks, setLurks] = useState<LurkSlots>([null, null]);
  const [now, setNow] = useState(() => Date.now());
  const [liveSync, setLiveSync] = useState<LiveSyncState | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsInitialSection, setSettingsInitialSection] = useState('settings-keys');
  const [replaceLurkFor, setReplaceLurkFor] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [undo, setUndo] = useState<UndoState | null>(null);
  const [undoing, setUndoing] = useState(false);
  const [jumpRequest, setJumpRequest] = useState<JumpRequest | null>(null);
  const [weeklyRecap, setWeeklyRecap] = useState<WeeklyRecap>(EMPTY_RECAP);
  const [sidePrefs, setSidePrefs] = useState<SideColumnPrefs>(loadSidePrefs);
  const [viewportWidth, setViewportWidth] = useState(() =>
    typeof window === 'undefined' ? 1440 : window.innerWidth,
  );
  const [cachedTheme, setCachedTheme] = useState<ThemeId>(readCachedTheme);
  const [themePreview, setThemePreview] = useState<ThemeId | null>(null);
  const viewportWidthRef = useRef(viewportWidth);
  const dragCleanupRef = useRef<(() => void) | null>(null);

  // Runs before the card moves to its new place, while the focused control is still in the old one.
  const pendingRecommendFocusRef = useRef<string | null>(null);
  const rememberRecommendFocus = useCallback(() => {
    const active = document.activeElement as HTMLElement | null;
    const control = active?.closest?.('.rail-recommend-card') ? active : null;
    pendingRecommendFocusRef.current = control?.getAttribute('aria-label') ?? null;
  }, []);
  const narrowRail = useMediaQuery(NARROW_RAIL_QUERY, rememberRecommendFocus);
  const prefersDark = usePrefersDarkScheme();

  useEffect(() => {
    const updateViewportWidth = () => {
      viewportWidthRef.current = window.innerWidth;
      setViewportWidth(window.innerWidth);
    };
    window.addEventListener('resize', updateViewportWidth);
    return () => window.removeEventListener('resize', updateViewportWidth);
  }, []);

  // The media query updates at the same moment as the viewport; keep the layout width in step even if resize is missed.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    viewportWidthRef.current = window.innerWidth;
    setViewportWidth(window.innerWidth);
  }, [narrowRail]);

  // Ending a drag on unmount keeps window listeners and the resizing cursor from leaking.
  useEffect(() => () => dragCleanupRef.current?.(), []);

  useEffect(() => {
    try {
      if (sidePrefs.left === undefined && sidePrefs.right === undefined) {
        window.localStorage.removeItem(SIDE_COLUMN_STORAGE_KEY);
      } else {
        window.localStorage.setItem(SIDE_COLUMN_STORAGE_KEY, JSON.stringify(sidePrefs));
      }
    } catch {
      // Storage can be full or blocked. Resizing still works for this session.
    }
  }, [sidePrefs]);

  const savedTheme = user ? normalizeTheme(user.theme) : cachedTheme;
  const activeTheme = resolveTheme((settingsOpen ? themePreview : null) ?? savedTheme, prefersDark);

  useEffect(() => {
    applyTheme(activeTheme);
  }, [activeTheme]);

  // Preview applies at once, but only a saved account theme reaches the boot cache.
  useEffect(() => {
    setCachedTheme((previous) => (previous === savedTheme ? previous : savedTheme));
    try {
      window.localStorage.setItem(THEME_CACHE_KEY, savedTheme);
    } catch {
      // Storage can be blocked. The theme still applies for this session.
    }
  }, [savedTheme]);

  const openSettings = useCallback(() => {
    setThemePreview(null);
    setSettingsInitialSection('settings-keys');
    setSettingsOpen(true);
  }, []);

  const closeSettings = useCallback(() => {
    setThemePreview(null);
    setSettingsOpen(false);
  }, []);

  const backToSettingsFromImport = useCallback(() => {
    setImportOpen(false);
    setThemePreview(null);
    setSettingsInitialSection('settings-import');
    setSettingsOpen(true);
  }, []);

  const sideLayout = computeSideLayout(viewportWidth, sidePrefs);

  const resizeSideColumn = useCallback((side: SideColumnKey, nextWidth: number) => {
    setSidePrefs((previous) => {
      const current = computeSideLayout(viewportWidthRef.current, previous);
      const other: SideColumnKey = side === 'left' ? 'right' : 'left';
      const currentWidth = current[side];
      const spec = SIDE_COLUMN_SPECS[side];
      const limit = side === 'left' ? current.maxLeft : current.maxRight;
      const next = Math.min(limit, Math.max(spec.min, Math.round(nextWidth)));
      if (next === currentWidth) return previous;
      const updated: SideColumnPrefs = { ...previous, [side]: next };
      // If the other column was held back by this window size, keep its visible width fixed while this one moves.
      if (previous[other] !== undefined && previous[other] !== current[other]) updated[other] = current[other];
      return updated;
    });
  }, []);

  const resetSideColumn = useCallback((side: SideColumnKey) => {
    setSidePrefs((previous) => {
      if (previous[side] === undefined) return previous;
      const updated = { ...previous };
      delete updated[side];
      return updated;
    });
  }, []);

  const startSideResize = (event: ReactPointerEvent<HTMLDivElement>, side: SideColumnKey) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    dragCleanupRef.current?.();
    const handle = event.currentTarget;
    const startX = event.clientX;
    const startWidth = sideLayout[side];
    handle.classList.add('is-dragging');
    document.body.classList.add('is-resizing-side');

    const onMove = (moveEvent: PointerEvent) => {
      const delta = moveEvent.clientX - startX;
      resizeSideColumn(side, side === 'left' ? startWidth + delta : startWidth - delta);
    };
    const stop = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
      handle.classList.remove('is-dragging');
      document.body.classList.remove('is-resizing-side');
      dragCleanupRef.current = null;
    };
    dragCleanupRef.current = stop;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
  };

  const handleSideResizeKey = (event: ReactKeyboardEvent<HTMLDivElement>, side: SideColumnKey) => {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      const step = event.key === 'ArrowLeft' ? -12 : 12;
      const direction = side === 'right' ? -1 : 1;
      resizeSideColumn(side, sideLayout[side] + step * direction);
    } else if (event.key === 'Home') {
      event.preventDefault();
      resetSideColumn(side);
    }
  };

  const toastIdRef = useRef(0);
  const hangoutRef = useRef<Hangout | null>(null);
  const prevLiveRef = useRef<Set<string> | null>(null);
  const lastMutationRef = useRef(0);
  const jumpIdRef = useRef(0);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const undoRef = useRef<() => void>(() => {});
  const undoAction = useCallback(
    (): ToastItem['action'] => ({ label: 'Undo', onClick: () => undoRef.current() }),
    [],
  );

  const pushToast = useCallback((message: string, tone: ToastTone = 'info', action?: ToastItem['action']) => {
    const id = ++toastIdRef.current;
    setToasts((previous) => [...previous.slice(-3), { id, message, tone, action }]);
    window.setTimeout(
      () => setToasts((previous) => previous.filter((toast) => toast.id !== id)),
      tone === 'live' ? 9000 : tone === 'error' ? 6000 : action ? 8000 : 4200,
    );
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts((previous) => previous.filter((toast) => toast.id !== id));
  }, []);

  useEffect(() => {
    hangoutRef.current = hangout;
  }, [hangout]);

  // Crossing the narrow breakpoint remounts the Recommended buttons, so return focus to the matching one.
  useEffect(() => {
    const label = pendingRecommendFocusRef.current;
    pendingRecommendFocusRef.current = null;
    if (!label) return;
    for (const button of document.querySelectorAll<HTMLElement>('.rail-recommend-card button[aria-label]')) {
      if (button.getAttribute('aria-label') === label) {
        button.focus({ preventScroll: true });
        break;
      }
    }
  }, [narrowRail]);

  // A single second-long tick powers live timers and the hangout clock.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const unlockAudio = useCallback(() => {
    try {
      if (!audioCtxRef.current) {
        const Ctor =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Ctor) return;
        audioCtxRef.current = new Ctor();
      }
      if (audioCtxRef.current.state === 'suspended') void audioCtxRef.current.resume();
    } catch {
      // Sound is optional. Alerts still show without it.
    }
  }, []);

  useEffect(() => {
    const handler = () => unlockAudio();
    window.addEventListener('pointerdown', handler, { once: true });
    window.addEventListener('keydown', handler, { once: true });
    return () => {
      window.removeEventListener('pointerdown', handler);
      window.removeEventListener('keydown', handler);
    };
  }, [unlockAudio]);

  const playChime = useCallback(() => {
    try {
      const context = audioCtxRef.current;
      if (!context) return;
      if (context.state === 'suspended') void context.resume();
      const start = context.currentTime;
      const notes: [number, number][] = [
        [659.25, 0],
        [880, 0.16],
      ];
      for (const [frequency, delay] of notes) {
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        oscillator.type = 'sine';
        oscillator.frequency.value = frequency;
        gain.gain.setValueAtTime(0.0001, start + delay);
        gain.gain.linearRampToValueAtTime(0.085, start + delay + 0.025);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + delay + 0.55);
        oscillator.connect(gain);
        gain.connect(context.destination);
        oscillator.start(start + delay);
        oscillator.stop(start + delay + 0.6);
      }
    } catch {
      // Ignore audio failures. The toast is the main alert.
    }
  }, []);

  const handleAuthExpired = useCallback(() => {
    prevLiveRef.current = null;
    hangoutRef.current = null;
    setUser(null);
    setStreamers([]);
    setHangout(null);
    setLurks([null, null]);
    setLiveSync(null);
    setWeeklyRecap(EMPTY_RECAP);
    setImportOpen(false);
    setSettingsOpen(false);
    setReplaceLurkFor(null);
    setThemePreview(null);
    setUndo(null);
    setUndoing(false);
    setJumpRequest(null);
    pushToast('Your session ended. Please sign in again.', 'info');
  }, [pushToast]);

  const handleActionError = useCallback(
    (error: unknown) => {
      if (error instanceof ApiError && error.status === 401) handleAuthExpired();
      else pushToast(errorMessage(error), 'error');
    },
    [handleAuthExpired, pushToast],
  );

  const applyData = useCallback(
    (data: WatchlistPayload, options: { alerts?: boolean } = {}) => {
      const checkAlerts = options.alerts !== false;
      setUser(data.user);
      setStreamers(data.streamers);
      setHangout(data.hangout);
      const nextLurks = normalizeLurks(data.lurks);
      setLurks(nextLurks);
      if (nextLurks.filter(Boolean).length < 2) setReplaceLurkFor(null);
      setLiveSync(data.liveSync ?? null);
      setWeeklyRecap(data.weeklyRecap ?? EMPTY_RECAP);
      setUndo(data.undo ?? null);
      hangoutRef.current = data.hangout;

      const liveSet = new Set(data.streamers.filter((streamer) => streamer.isLive).map((streamer) => streamer.login));
      const previous = prevLiveRef.current;
      if (previous && checkAlerts && data.user.alertMode !== 'off') {
        const mode = data.user.alertMode;
        const newlyLive = data.streamers.filter(
          (streamer) =>
            streamer.isLive &&
            !previous.has(streamer.login) &&
            streamer.login !== data.hangout?.login &&
            (mode === 'all' || streamer.favorite),
        );
        if (newlyLive.length > 0) {
          if (data.user.soundEnabled) playChime();
          if (data.user.notifyEnabled) newlyLive.forEach(showDesktopNotification);
          if (newlyLive.length === 1) {
            const streamer = newlyLive[0];
            pushToast(
              `${streamerName(streamer)} is live now${streamer.gameName ? ` · ${streamer.gameName}` : ''}`,
              'live',
            );
          } else {
            const names = newlyLive
              .slice(0, 3)
              .map((streamer) => streamerName(streamer))
              .join(', ');
            pushToast(
              `${newlyLive.length} friends are live now: ${names}${newlyLive.length > 3 ? '…' : ''}`,
              'live',
            );
          }
        }
      }
      prevLiveRef.current = liveSet;
    },
    [playChime, pushToast],
  );

  const hydrateSession = useCallback(async () => {
    const data = await api<WatchlistPayload>('/watchlist');
    prevLiveRef.current = null;
    applyData(data, { alerts: false });
  }, [applyData]);

  const refreshMeta = useCallback(async () => {
    const metaResponse = await api<Meta>(`/meta?origin=${encodeURIComponent(window.location.origin)}`);
    setMeta(metaResponse);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const metaResponse = await api<Meta>(`/meta?origin=${encodeURIComponent(window.location.origin)}`);
        if (cancelled) return;
        setMeta(metaResponse);
        // A password reset link must open the reset form even when this browser has a session.
        if (!new URLSearchParams(window.location.search).get('reset')) {
          try {
            await hydrateSession();
          } catch (error) {
            if (!(error instanceof ApiError) || error.status !== 401) {
              if (!cancelled) setBootError(errorMessage(error));
            }
          }
        }
      } catch (error) {
        if (!cancelled) setBootError(errorMessage(error));
      } finally {
        if (!cancelled) setBooting(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [hydrateSession]);

  // Show the result of a Twitch following-list import after the OAuth redirect.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const result = params.get('import');
    if (!result) return;
    if (result === 'ok') {
      const added = params.get('added') || '0';
      const skipped = params.get('skipped') || '0';
      pushToast(
        `Twitch import finished: ${added} added${skipped !== '0' ? `, ${skipped} skipped` : ''}.`,
        'success',
      );
    } else if (result === 'error') {
      pushToast(params.get('message') || 'Twitch import did not finish.', 'error');
    }
    window.history.replaceState({}, '', window.location.pathname);
  }, [pushToast]);

  const handleLogout = useCallback(async () => {
    try {
      await api('/auth/logout', { method: 'POST' });
    } catch {
      // Signing out locally still matters even if the server is unreachable.
    }
    prevLiveRef.current = null;
    hangoutRef.current = null;
    setUser(null);
    setStreamers([]);
    setHangout(null);
    setLurks([null, null]);
    setLiveSync(null);
    setWeeklyRecap(EMPTY_RECAP);
    setImportOpen(false);
    setSettingsOpen(false);
    setReplaceLurkFor(null);
    setThemePreview(null);
    setUndo(null);
    setUndoing(false);
    setJumpRequest(null);
  }, []);

  const handleSync = useCallback(async () => {
    if (syncing) return;
    setSyncing(true);
    try {
      const data = await api<WatchlistPayload>('/sync', { method: 'POST' });
      if (Date.now() - lastMutationRef.current > 600) {
        applyData(data, { alerts: true });
      }
    } catch (error) {
      handleActionError(error);
    } finally {
      setSyncing(false);
    }
  }, [applyData, handleActionError, syncing]);

  // Poll for live-status changes while signed in. Hidden browser tabs wait until they are visible
  // again, but the desktop app keeps polling while its window is tucked away in the tray.
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    const keepPollingInTray = Boolean(window.desktop?.isDesktop);
    const tick = async () => {
      if (document.hidden && !keepPollingInTray) return;
      try {
        const data = await api<WatchlistPayload>('/sync', { method: 'POST' });
        if (cancelled) return;
        if (Date.now() - lastMutationRef.current < 1200) return;
        applyData(data, { alerts: true });
      } catch (error) {
        if (cancelled) return;
        if (error instanceof ApiError && error.status === 401) handleAuthExpired();
      }
    };
    const interval = window.setInterval(() => void tick(), POLL_INTERVAL_MS);
    const onVisibility = () => {
      if (!document.hidden) void tick();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
    };
    // The interval should only restart when the signed-in account changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, applyData, handleAuthExpired]);

  // EventSub live changes arrive over server-sent events, so alerts can show at once
  // instead of waiting for the next 30-second poll. The EventSource reconnects on its own.
  useEffect(() => {
    if (!user || typeof EventSource !== 'function') return;
    const source = new EventSource('/api/events');
    let cancelled = false;
    let inFlight = false;
    const onSync = async () => {
      if (cancelled || inFlight) return;
      if (document.hidden && !window.desktop?.isDesktop) return;
      inFlight = true;
      try {
        const data = await api<WatchlistPayload>('/sync', { method: 'POST' });
        if (cancelled) return;
        if (Date.now() - lastMutationRef.current < 1200) return;
        applyData(data, { alerts: true });
      } catch (error) {
        if (!cancelled && error instanceof ApiError && error.status === 401) handleAuthExpired();
      } finally {
        inFlight = false;
      }
    };
    source.addEventListener('sync', () => void onSync());
    return () => {
      cancelled = true;
      source.close();
    };
    // The connection should only restart when the signed-in account changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, applyData, handleAuthExpired]);

  // Keep the desktop login item in step with the saved account setting.
  useEffect(() => {
    if (!user || !window.desktop?.isDesktop) return;
    window.desktop.setLaunchAtLogin?.(Boolean(user.launchAtLogin));
  }, [user?.id, user?.launchAtLogin]);

  const handleWatch = useCallback(
    async (login: string, replaceSlot?: LurkSlotNumber) => {
      const plan = lurkSlotsForHangout(lurks, login, replaceSlot ?? null);
      if (replaceSlot === undefined && plan.error === 'replace-required') {
        setReplaceLurkFor(login);
        return;
      }
      if (replaceSlot !== undefined) setReplaceLurkFor(null);
      lastMutationRef.current = Date.now();
      try {
        const response = await api<WatchResult>(`/watchlist/${encodeURIComponent(login)}/watch`, {
          method: 'POST',
          ...(replaceSlot === undefined ? {} : { body: { replaceSlot } }),
        });
        const wasSameHangout = hangoutRef.current?.login === login;
        setStreamers((previous) =>
          previous.map((streamer) => (streamer.login === login ? response.streamer : streamer)),
        );
        setHangout(response.hangout);
        setLurks(normalizeLurks(response.lurks));
        hangoutRef.current = response.hangout;
        lastMutationRef.current = Date.now();
        setUndo(response.undo);
        setWeeklyRecap(response.weeklyRecap);

        const copied = await copyToClipboard(response.statement);
        const name = streamerName(response.streamer);
        const undoButton = response.undo ? undoAction() : undefined;
        const hangoutMessage =
          replaceSlot === undefined ? `Hanging out with ${name}.` : `Hanging out with ${name} in place of Lurk ${replaceSlot}.`;
        if (copied) {
          pushToast(
            wasSameHangout
              ? `Visit marked and statement copied. The timer keeps going.`
              : `${hangoutMessage} Statement copied and visit marked.`,
            'success',
            undoButton,
          );
        } else {
          pushToast(
            wasSameHangout
              ? 'Visit marked. Use Copy in the sidebar to copy your statement.'
              : `${hangoutMessage} Use Copy in the sidebar for your statement.`,
            'info',
            undoButton,
          );
        }
      } catch (error) {
        handleActionError(error);
      }
    },
    [handleActionError, lurks, pushToast, undoAction],
  );

  const handleLurk = useCallback(
    async (login: string) => {
      lastMutationRef.current = Date.now();
      try {
        const response = await api<LurkResult>(`/watchlist/${encodeURIComponent(login)}/lurk`, {
          method: 'POST',
        });
        setStreamers((previous) =>
          previous.map((streamer) => (streamer.login === login ? response.streamer : streamer)),
        );
        setLurks(normalizeLurks(response.lurks));
        lastMutationRef.current = Date.now();
        setUndo(response.undo);
        setWeeklyRecap(response.weeklyRecap);

        const copied = await copyToClipboard(response.statement);
        const name = streamerName(response.streamer);
        const slotLabel = `Lurk ${response.lurkSlot}`;
        if (response.alreadyLurking) {
          pushToast(
            copied
              ? `Already lurking on ${name} in ${slotLabel}. Statement copied. The timer keeps going.`
              : `Already lurking on ${name} in ${slotLabel}. The timer keeps going.`,
            'info',
          );
        } else {
          const undoButton = response.undo ? undoAction() : undefined;
          if (copied) {
            pushToast(`Lurking on ${name} in ${slotLabel}. Statement copied.`, 'success', undoButton);
          } else {
            pushToast(
              `Lurking on ${name} in ${slotLabel}. Use Copy in the sidebar for your statement.`,
              'info',
              undoButton,
            );
          }
        }
      } catch (error) {
        handleActionError(error);
      }
    },
    [handleActionError, pushToast, undoAction],
  );

  const handleEndLurk = useCallback(
    async (slot: LurkSlotNumber) => {
      lastMutationRef.current = Date.now();
      try {
        const response = await api<LurkEndResult>(`/lurk/${slot}/end`, { method: 'POST' });
        setLurks(normalizeLurks(response.lurks));
        lastMutationRef.current = Date.now();
        setUndo(response.undo);
        pushToast(`Lurk ${slot} ended. The timer stopped.`, 'info', response.undo ? undoAction() : undefined);
      } catch (error) {
        handleActionError(error);
      }
    },
    [handleActionError, pushToast, undoAction],
  );

  const handleCopyLurkStatement = useCallback(
    async (login: string) => {
      const statement = `currently lurking at https://twitch.tv/${login}`;
      const copied = await copyToClipboard(statement);
      if (copied) pushToast('Lurk statement copied to your clipboard.', 'success');
      else pushToast('Could not copy automatically. Select the lurk statement text and copy it.', 'error');
      return copied;
    },
    [pushToast],
  );

  const handleJumpToStreamer = useCallback((login: string) => {
    jumpIdRef.current += 1;
    setJumpRequest({ login, id: jumpIdRef.current });
  }, []);

  const handleVisit = useCallback(
    async (login: string) => {
      lastMutationRef.current = Date.now();
      try {
        const response = await api<VisitResult>(`/watchlist/${encodeURIComponent(login)}/visit`, {
          method: 'POST',
        });
        setStreamers((previous) =>
          previous.map((streamer) => (streamer.login === login ? response.streamer : streamer)),
        );
        lastMutationRef.current = Date.now();
        setUndo(response.undo);
        setWeeklyRecap(response.weeklyRecap);
        pushToast(
          `Marked ${streamerName(response.streamer)} as visited.`,
          'success',
          response.undo ? undoAction() : undefined,
        );
      } catch (error) {
        handleActionError(error);
      }
    },
    [handleActionError, pushToast, undoAction],
  );

  const handleResetStreak = useCallback(
    async (login: string) => {
      lastMutationRef.current = Date.now();
      try {
        const response = await api<StreamerResult>(`/watchlist/${encodeURIComponent(login)}/streak/reset`, {
          method: 'POST',
        });
        setStreamers((previous) =>
          previous.map((streamer) => (streamer.login === login ? response.streamer : streamer)),
        );
        lastMutationRef.current = Date.now();
        setUndo(response.undo);
        pushToast(
          `Streak for ${streamerName(response.streamer)} reset to 0.`,
          'info',
          response.undo ? undoAction() : undefined,
        );
      } catch (error) {
        handleActionError(error);
      }
    },
    [handleActionError, pushToast, undoAction],
  );

  const handleEditStreak = useCallback(
    async (login: string, current: number, best: number) => {
      lastMutationRef.current = Date.now();
      try {
        const response = await api<StreamerResult>(`/watchlist/${encodeURIComponent(login)}/streak`, {
          method: 'PATCH',
          body: { current, best },
        });
        setStreamers((previous) =>
          previous.map((streamer) => (streamer.login === login ? response.streamer : streamer)),
        );
        lastMutationRef.current = Date.now();
        setUndo(response.undo);
        pushToast(
          `Streak for ${streamerName(response.streamer)} set to ${response.streamer.streamStreak} current and ${response.streamer.streamStreakBest} best.`,
          'success',
          response.undo ? undoAction() : undefined,
        );
        return true;
      } catch (error) {
        handleActionError(error);
        return false;
      }
    },
    [handleActionError, pushToast, undoAction],
  );

  const handleToggleFavorite = useCallback(
    async (login: string, favorite: boolean) => {
      lastMutationRef.current = Date.now();
      try {
        const response = await api<StreamerResult>(`/watchlist/${encodeURIComponent(login)}`, {
          method: 'PATCH',
          body: { favorite },
        });
        setStreamers((previous) =>
          previous.map((streamer) => (streamer.login === login ? response.streamer : streamer)),
        );
        lastMutationRef.current = Date.now();
        setUndo(response.undo);
        pushToast(
          favorite
            ? `${streamerName(response.streamer)} is now a favorite.`
            : `${streamerName(response.streamer)} was removed from favorites.`,
          favorite ? 'success' : 'info',
          response.undo ? undoAction() : undefined,
        );
      } catch (error) {
        handleActionError(error);
      }
    },
    [handleActionError, pushToast, undoAction],
  );

  const handleSetNickname = useCallback(
    async (login: string, nickname: string) => {
      lastMutationRef.current = Date.now();
      try {
        const response = await api<StreamerResult>(`/watchlist/${encodeURIComponent(login)}`, {
          method: 'PATCH',
          body: { nickname },
        });
        setStreamers((previous) =>
          previous.map((streamer) => (streamer.login === login ? response.streamer : streamer)),
        );
        lastMutationRef.current = Date.now();
        setUndo(response.undo);
        const name = streamerName(response.streamer);
        pushToast(
          response.streamer.nickname ? `Nickname saved for ${name}.` : `Nickname cleared. Showing ${name}.`,
          response.streamer.nickname ? 'success' : 'info',
          response.undo ? undoAction() : undefined,
        );
        return true;
      } catch (error) {
        handleActionError(error);
        return false;
      }
    },
    [handleActionError, pushToast, undoAction],
  );

  const handleRemove = useCallback(
    async (login: string) => {
      lastMutationRef.current = Date.now();
      const saved = streamers.find((streamer) => streamer.login === login);
      const name = saved ? streamerName(saved) : `@${login}`;
      try {
        const response = await api<WatchlistPayload & { removed: string }>(
          `/watchlist/${encodeURIComponent(login)}`,
          { method: 'DELETE' },
        );
        applyData(response, { alerts: false });
        lastMutationRef.current = Date.now();
        pushToast(`Removed ${name} from your watchlist.`, 'info', response.undo ? undoAction() : undefined);
      } catch (error) {
        handleActionError(error);
      }
    },
    [applyData, handleActionError, pushToast, streamers, undoAction],
  );

  const handleAddStreamer = useCallback(
    async (channel: string) => {
      lastMutationRef.current = Date.now();
      try {
        const result = await api<WatchlistPayload & { streamer: Streamer }>('/watchlist', {
          method: 'POST',
          body: { channel },
        });
        applyData(result, { alerts: false });
        lastMutationRef.current = Date.now();
        pushToast(
          `Added ${streamerName(result.streamer)} to your watchlist.`,
          'success',
          result.undo ? undoAction() : undefined,
        );
        return true;
      } catch (error) {
        handleActionError(error);
        return false;
      }
    },
    [applyData, handleActionError, pushToast, undoAction],
  );

  const handleUndo = useCallback(async () => {
    if (undoing || !undo) return;
    setUndoing(true);
    lastMutationRef.current = Date.now();
    try {
      const data = await api<UndoResult>('/undo', { method: 'POST' });
      applyData(data, { alerts: false });
      lastMutationRef.current = Date.now();
      pushToast(`Undid: ${data.undoneLabel}.`, 'success');
    } catch (error) {
      if (error instanceof ApiError && error.status === 410) {
        setUndo(null);
        pushToast('That action can no longer be undone.', 'info');
      } else {
        handleActionError(error);
      }
    } finally {
      setUndoing(false);
    }
  }, [applyData, handleActionError, pushToast, undo, undoing]);
  undoRef.current = () => void handleUndo();

  const handleEndHangout = useCallback(async () => {
    lastMutationRef.current = Date.now();
    try {
      const response = await api<HangoutEndResult>('/hangout/end', { method: 'POST' });
      setHangout(null);
      hangoutRef.current = null;
      lastMutationRef.current = Date.now();
      setUndo(response.undo);
      pushToast('Hangout ended. The timer stopped.', 'info', response.undo ? undoAction() : undefined);
    } catch (error) {
      handleActionError(error);
    }
  }, [handleActionError, pushToast, undoAction]);

  const handleCopyStatement = useCallback(async () => {
    const current = hangoutRef.current;
    if (!current) return false;
    const statement = `currently hanging out at https://twitch.tv/${current.login}`;
    const copied = await copyToClipboard(statement);
    if (copied) pushToast('Statement copied to your clipboard.', 'success');
    else pushToast('Could not copy automatically. Select the statement text and copy it.', 'error');
    return copied;
  }, [pushToast]);

  const handleUpdatedUser = useCallback((updated: User) => {
    lastMutationRef.current = Date.now();
    setUser(updated);
  }, []);

  if (booting || !meta) {
    return (
      <div className="boot-screen">
        <div className="boot-orb" aria-hidden="true" />
        <div className="boot-card">
          <Logo />
          {bootError ? (
            <>
              <p className="boot-text">{bootError}</p>
              <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>
                Try again
              </button>
            </>
          ) : (
            <>
              <LoaderCircle size={24} className="spin boot-spinner" aria-hidden="true" />
              <p className="boot-text">Waking up your watchlist…</p>
            </>
          )}
        </div>
      </div>
    );
  }

  const hangoutStreamer = hangout ? streamers.find((streamer) => streamer.login === hangout.login) ?? null : null;
  // On narrow screens Recommended renders above the main list, so the keyboard tab order follows the screen.
  const showMobileRecommendations =
    narrowRail && user !== null && normalizeRecommendationSettings(user.recommendations).enabled;

  const sideVars = {
    '--sidebar-width': `${sideLayout.left}px`,
    '--rail-width': `${sideLayout.right}px`,
  } as CSSProperties;

  return (
    <>
      {!user ? (
        <AuthScreen meta={meta} onAuthed={hydrateSession} pushToast={pushToast} />
      ) : (
        <div className="app-shell" style={sideVars}>
          <Sidebar
            user={user}
            hangout={hangout}
            streamer={hangoutStreamer}
            streamers={streamers}
            lurks={lurks}
            now={now}
            undoLabel={undo?.label ?? null}
            undoing={undoing}
            onCopy={handleCopyStatement}
            onCopyLurk={handleCopyLurkStatement}
            onEndHangout={handleEndHangout}
            onEndLurk={handleEndLurk}
            onAddStreamer={handleAddStreamer}
            onUndo={handleUndo}
            onOpenSettings={openSettings}
            onLogout={handleLogout}
          />
          {!narrowRail && (
            <div
              className="side-resizer side-resizer-left"
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize left column"
              aria-describedby="side-resize-help"
              aria-valuemin={LEFT_COLUMN_WIDTH.min}
              aria-valuemax={sideLayout.maxLeft}
              aria-valuenow={sideLayout.left}
              tabIndex={0}
              title="Drag or use the arrow keys to resize. Double-click or press Home to reset."
              onPointerDown={(event) => startSideResize(event, 'left')}
              onDoubleClick={() => resetSideColumn('left')}
              onKeyDown={(event) => handleSideResizeKey(event, 'left')}
            />
          )}
          {showMobileRecommendations && (
            <div className="mobile-recommend">
              <RecommendCard
                streamers={streamers}
                hangout={hangout}
                lurks={lurks}
                now={now}
                recommendations={user.recommendations}
                onWatch={handleWatch}
                onLurk={handleLurk}
                onJump={handleJumpToStreamer}
              />
            </div>
          )}
          <Watchlist
            user={user}
            streamers={streamers}
            hangout={hangout}
            lurks={lurks}
            now={now}
            mode={meta.mode}
            syncing={syncing}
            liveSync={liveSync}
            onSync={() => void handleSync()}
            onWatch={handleWatch}
            onLurk={handleLurk}
            onVisit={handleVisit}
            onToggleFavorite={handleToggleFavorite}
            onSetNickname={handleSetNickname}
            onRemove={handleRemove}
            onOpenSettings={openSettings}
            pushToast={pushToast}
            jumpRequest={jumpRequest}
          />
          {!narrowRail && (
            <div
              className="side-resizer side-resizer-right"
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize right column"
              aria-describedby="side-resize-help"
              aria-valuemin={RIGHT_COLUMN_WIDTH.min}
              aria-valuemax={sideLayout.maxRight}
              aria-valuenow={sideLayout.right}
              tabIndex={0}
              title="Drag or use the arrow keys to resize. Double-click or press Home to reset."
              onPointerDown={(event) => startSideResize(event, 'right')}
              onDoubleClick={() => resetSideColumn('right')}
              onKeyDown={(event) => handleSideResizeKey(event, 'right')}
            />
          )}
          <RightRail
            streamers={streamers}
            hangout={hangout}
            lurks={lurks}
            now={now}
            recommendations={user.recommendations}
            showRecommendations={!narrowRail}
            weeklyRecap={weeklyRecap}
            onWatch={handleWatch}
            onLurk={handleLurk}
            onJump={handleJumpToStreamer}
            onResetStreak={handleResetStreak}
            onEditStreak={handleEditStreak}
          />
          {!narrowRail && (
            <span id="side-resize-help" className="sr-only">
              Drag or use the left and right arrow keys to resize each side column. Double-click or press Home to reset
              it.
            </span>
          )}

          <ImportModal
            open={importOpen}
            onClose={() => setImportOpen(false)}
            onBackToSettings={backToSettingsFromImport}
            meta={meta}
            onApplyData={applyData}
            onUndo={() => void handleUndo()}
            pushToast={pushToast}
          />
          <SettingsModal
            open={settingsOpen}
            onClose={closeSettings}
            initialSection={settingsInitialSection}
            meta={meta}
            onMetaRefresh={refreshMeta}
            onThemePreview={setThemePreview}
            user={user}
            mode={meta.mode}
            systemTheme={resolveTheme(SYSTEM_THEME, prefersDark)}
            onUpdated={handleUpdatedUser}
            onDemoData={applyData}
            onUndo={() => void handleUndo()}
            onOpenImport={() => {
              closeSettings();
              setImportOpen(true);
            }}
            pushToast={pushToast}
          />
          <ReplaceLurkModal
            targetLogin={replaceLurkFor}
            streamers={streamers}
            lurks={lurks}
            onCancel={() => setReplaceLurkFor(null)}
            onReplace={(login, slot) => {
              setReplaceLurkFor(null);
              void handleWatch(login, slot);
            }}
          />
        </div>
      )}

      <div className="toast-stack" aria-live="polite" aria-atomic="false" style={user ? sideVars : undefined}>
        {toasts.map((toast) => {
          const Icon = toast.tone === 'live' ? Radio : toast.tone === 'success' ? Check : toast.tone === 'error' ? AlertCircle : Info;
          return (
            <div key={toast.id} className={`toast toast-${toast.tone}`} role="status">
              <span className="toast-icon" aria-hidden="true">
                {toast.tone === 'live' ? <Heart size={17} fill="currentColor" /> : <Icon size={17} />}
              </span>
              <span className="toast-message">{toast.message}</span>
              {toast.action && (
                <button
                  type="button"
                  className="toast-action"
                  onClick={() => {
                    toast.action?.onClick();
                    dismissToast(toast.id);
                  }}
                >
                  {toast.action.label}
                </button>
              )}
              <button
                type="button"
                className="toast-close"
                onClick={() => dismissToast(toast.id)}
                aria-label="Dismiss notification"
              >
                <X size={15} />
              </button>
            </div>
          );
        })}
      </div>
    </>
  );
}
