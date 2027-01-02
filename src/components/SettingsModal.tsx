import { useEffect, useRef, useState, type ChangeEvent, type FormEvent, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import {
  Bell,
  BellOff,
  BellRing,
  CalendarDays,
  Check,
  Clock3,
  Copy,
  Download,
  KeyRound,
  Laptop,
  LoaderCircle,
  Monitor,
  Palette,
  RefreshCw,
  Sparkles,
  Star,
  Upload,
  UserRound,
  Volume2,
} from 'lucide-react';
import { api, errorMessage } from '../api';
import { makeAvatar } from '../lib/avatars';
import { copyToClipboard } from '../lib/clipboard';
import {
  normalizeRecommendationSettings,
  recommendationRuleError,
  RECOMMENDATION_SETTING_LIMITS,
} from '../../shared/recommend-settings.mjs';
import {
  SYSTEM_DARK_THEME,
  SYSTEM_LIGHT_THEME,
  SYSTEM_THEME,
  THEME_OPTIONS,
  normalizeTheme,
  type PaletteThemeId,
} from '../../shared/themes.mjs';
import type { AlertMode, DemoResult, Meta, RecapRange, ThemeId, ToastItem, ToastTone, UpdateInfo, User, WatchlistPayload } from '../types';
import { AvatarPicker } from './AvatarPicker';
import { Modal } from './Modal';
import { TwitchKeyCheck } from './TwitchKeyCheck';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  initialSection?: string;
  meta: Meta;
  onMetaRefresh?: () => Promise<void> | void;
  user: User;
  mode: 'demo' | 'twitch';
  systemTheme: PaletteThemeId;
  onThemePreview: (theme: ThemeId | null) => void;
  onUpdated: (user: User) => void;
  onDemoData: (data: WatchlistPayload, options?: { alerts?: boolean }) => void;
  onUndo?: () => void;
  onOpenImport: () => void;
  pushToast: (message: string, tone?: ToastTone, action?: ToastItem['action']) => void;
}

type NotificationState = NotificationPermission | 'unsupported';

function notificationState(): NotificationState {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  return Notification.permission;
}

const ALERT_CHOICES: { value: AlertMode; title: string; text: string; icon: typeof Star }[] = [
  { value: 'favorites', title: 'Favorites only', text: 'Only the streamers you star.', icon: Star },
  { value: 'all', title: 'Everyone', text: 'Anyone on your watchlist goes live.', icon: BellRing },
  { value: 'off', title: 'No alerts', text: 'Keep things quiet.', icon: BellOff },
];

interface RecommendationFormState {
  enabled: boolean;
  minDays: string;
  minPercent: string;
  maxPercent: string;
  includeNeverVisited: boolean;
}

function recommendationFormFrom(user: User): RecommendationFormState {
  const settings = normalizeRecommendationSettings(user.recommendations);
  return {
    enabled: settings.enabled,
    minDays: String(settings.minDays),
    minPercent: String(settings.minPercent),
    maxPercent: String(settings.maxPercent),
    includeNeverVisited: settings.includeNeverVisited,
  };
}

export function SettingsModal({
  open,
  onClose,
  initialSection = 'settings-keys',
  meta,
  onMetaRefresh,
  user,
  mode,
  systemTheme,
  onThemePreview,
  onUpdated,
  onDemoData,
  onUndo,
  onOpenImport,
  pushToast,
}: SettingsModalProps) {
  const [displayName, setDisplayName] = useState(user.displayName);
  const [email, setEmail] = useState(user.email ?? '');
  const [avatarSeed, setAvatarSeed] = useState(user.avatarSeed);
  const [alertMode, setAlertMode] = useState<AlertMode>(user.alertMode);
  const [soundEnabled, setSoundEnabled] = useState(user.soundEnabled);
  const [notifyEnabled, setNotifyEnabled] = useState(user.notifyEnabled);
  const [recommendationForm, setRecommendationForm] = useState(() => recommendationFormFrom(user));
  const [recommendationError, setRecommendationError] = useState('');
  const [permission, setPermission] = useState<NotificationState>(notificationState);
  const [busy, setBusy] = useState(false);
  const [demoBusy, setDemoBusy] = useState(false);
  const [error, setError] = useState('');
  const [recapRange, setRecapRange] = useState<RecapRange>(user.recapRange ?? 'rolling');
  const [theme, setTheme] = useState<ThemeId>(() => normalizeTheme(user.theme));
  const [launchAtLogin, setLaunchAtLogin] = useState(Boolean(user.launchAtLogin));
  const [backupBusy, setBackupBusy] = useState(false);
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [recoveryCode, setRecoveryCode] = useState<string | null>(null);
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const [codeCopied, setCodeCopied] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [updateBusy, setUpdateBusy] = useState(false);
  const [updateError, setUpdateError] = useState('');
  const [activeSection, setActiveSection] = useState('settings-keys');
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setDisplayName(user.displayName);
    setEmail(user.email ?? '');
    setAvatarSeed(user.avatarSeed);
    setAlertMode(user.alertMode);
    setSoundEnabled(user.soundEnabled);
    setNotifyEnabled(user.notifyEnabled);
    setRecommendationForm(recommendationFormFrom(user));
    setRecommendationError('');
    setPermission(notificationState());
    setError('');
    setRecapRange(user.recapRange ?? 'rolling');
    setTheme(normalizeTheme(user.theme));
    setLaunchAtLogin(Boolean(user.launchAtLogin));
    setRecoveryCode(null);
    setCodeCopied(false);
    setUpdateInfo(null);
    setUpdateError('');
    setActiveSection(initialSection);
    // Only the account identity should reset the form; polling creates a new user object.
  }, [initialSection, open, user.id]);

  const previewAvatar = makeAvatar(displayName.trim() || user.displayName, avatarSeed);
  const alertsQuiet = alertMode === 'off';
  const desktopBlocked = permission === 'denied' || permission === 'unsupported';
  const desktopSettings = typeof window !== 'undefined' && Boolean(window.desktop?.isDesktop);

  const updateRecommendationForm = (patch: Partial<RecommendationFormState>) => {
    setRecommendationForm((previous) => ({ ...previous, ...patch }));
    setRecommendationError('');
  };

  const handleSave = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    const cleanName = displayName.trim();
    if (!cleanName) {
      setError('Add a display name so friends know who you are.');
      return;
    }
    const minDays = Number(recommendationForm.minDays);
    const minPercent = Number(recommendationForm.minPercent);
    const maxPercent = Number(recommendationForm.maxPercent);
    const ruleError = recommendationRuleError({ minDays, minPercent, maxPercent });
    if (ruleError) {
      setRecommendationError(ruleError);
      return;
    }
    setBusy(true);
    try {
      let wantNotify = notifyEnabled;
      if (!alertsQuiet && wantNotify && permission === 'default') {
        try {
          const answer = await Notification.requestPermission();
          setPermission(answer);
          if (answer !== 'granted') {
            wantNotify = false;
            setNotifyEnabled(false);
            pushToast('Desktop notifications were not allowed. In-app alerts still work.', 'info');
          }
        } catch {
          wantNotify = false;
          setNotifyEnabled(false);
        }
      }
      if (permission === 'denied' || permission === 'unsupported') wantNotify = false;

      const response = await api<{ user: User }>('/me', {
        method: 'PATCH',
        body: {
          displayName: cleanName,
          email: email.trim(),
          avatarSeed,
          alertMode,
          soundEnabled,
          notifyEnabled: wantNotify,
          recommendations: {
            enabled: recommendationForm.enabled,
            minDays,
            minPercent,
            maxPercent,
            includeNeverVisited: recommendationForm.includeNeverVisited,
          },
          recapRange,
          theme,
          launchAtLogin,
        },
      });
      const rangeChanged = (user.recapRange ?? 'rolling') !== recapRange;
      onUpdated(response.user);
      if (rangeChanged) {
        // Refresh the recap numbers right away so the new week range shows at once.
        try {
          const data = await api<WatchlistPayload>('/watchlist');
          onDemoData(data, { alerts: false });
        } catch {
          // The next poll will pick up the new recap.
        }
      }
      pushToast('Your settings are saved.', 'success');
      onClose();
    } catch (saveError) {
      setError(errorMessage(saveError));
    } finally {
      setBusy(false);
    }
  };

  const handleSimulate = async () => {
    setDemoBusy(true);
    try {
      const response = await api<DemoResult>('/demo/toggle-live', { method: 'POST' });
      onDemoData(response, { alerts: true });
      if (response.toggled) {
        // If alert settings match, the live alert shows on its own. A small info toast covers the other cases.
        const toggledStreamer = response.streamers.find((streamer) => streamer.login === response.toggled?.login);
        const willAlert =
          !alertsQuiet &&
          (alertMode === 'all' || Boolean(toggledStreamer?.favorite)) &&
          response.hangout?.login !== response.toggled.login;
        if (!willAlert) pushToast(`${response.toggled.displayName} is now live (demo).`, 'info');
        onClose();
      } else {
        pushToast('Demo live status reset. Everyone on this list is offline again.', 'info');
      }
    } catch (demoError) {
      pushToast(errorMessage(demoError), 'error');
    } finally {
      setDemoBusy(false);
    }
  };

  const handleExport = async () => {
    setBackupBusy(true);
    try {
      const response = await fetch('/api/watchlist/export', { credentials: 'same-origin' });
      if (!response.ok) throw new Error('Could not export your watchlist. Please try again.');
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      const day = new Date().toISOString().slice(0, 10);
      link.href = url;
      link.download = `hanging-out-watchlist-${day}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      pushToast('Watchlist backup downloaded.', 'success');
    } catch (exportError) {
      pushToast(errorMessage(exportError), 'error');
    } finally {
      setBackupBusy(false);
    }
  };

  const handleRestoreFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setRestoreBusy(true);
    try {
      let parsed: unknown;
      try {
        parsed = JSON.parse(await file.text());
      } catch {
        throw new Error('That file is not a valid watchlist backup.');
      }
      const streamers = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === 'object' && Array.isArray((parsed as { streamers?: unknown }).streamers)
          ? (parsed as { streamers: unknown[] }).streamers
          : null;
      if (!streamers) throw new Error('That file has no saved streamers.');
      const result = await api<WatchlistPayload & { added: string[]; updated: string[]; skipped: number }>(
        '/watchlist/restore',
        { method: 'POST', body: { streamers } },
      );
      onDemoData(result, { alerts: false });
      const parts: string[] = [];
      if (result.added.length > 0) parts.push(`${result.added.length} added`);
      if (result.updated.length > 0) parts.push(`${result.updated.length} updated`);
      if (result.skipped > 0) parts.push(`${result.skipped} already there`);
      pushToast(
        parts.length > 0 ? `Watchlist restored: ${parts.join(', ')}.` : 'Your watchlist already matches that backup.',
        'success',
        result.undo && onUndo ? { label: 'Undo', onClick: onUndo } : undefined,
      );
      if (result.added.length > 0 || result.updated.length > 0) onClose();
    } catch (restoreError) {
      pushToast(errorMessage(restoreError), 'error');
    } finally {
      setRestoreBusy(false);
    }
  };

  const handleRegenerateRecovery = async () => {
    setRecoveryBusy(true);
    setCodeCopied(false);
    try {
      const response = await api<{ code: string; user: User }>('/auth/recovery/regenerate', { method: 'POST' });
      setRecoveryCode(response.code);
      onUpdated(response.user);
      pushToast('New recovery code created. Save it somewhere safe.', 'success');
    } catch (recoveryError) {
      pushToast(errorMessage(recoveryError), 'error');
    } finally {
      setRecoveryBusy(false);
    }
  };

  const handleCopyCode = async () => {
    if (!recoveryCode) return;
    const copied = await copyToClipboard(recoveryCode);
    if (copied) {
      setCodeCopied(true);
      pushToast('Recovery code copied to your clipboard.', 'success');
    } else {
      pushToast('Could not copy automatically. Select the code and copy it.', 'error');
    }
  };

  const handleCheckUpdates = async () => {
    setUpdateBusy(true);
    setUpdateError('');
    try {
      const info = await api<UpdateInfo>('/update');
      setUpdateInfo(info);
    } catch (checkError) {
      setUpdateError(errorMessage(checkError));
    } finally {
      setUpdateBusy(false);
    }
  };

  const systemPaletteLabel = THEME_OPTIONS.find((option) => option.id === systemTheme)?.label ?? '';

  const handleThemeKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>, index: number) => {
    let nextIndex = index;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') nextIndex = (index + 1) % THEME_OPTIONS.length;
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      nextIndex = (index - 1 + THEME_OPTIONS.length) % THEME_OPTIONS.length;
    } else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = THEME_OPTIONS.length - 1;
    else return;
    event.preventDefault();
    const next = THEME_OPTIONS[nextIndex];
    setTheme(next.id);
    onThemePreview(next.id);
    event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[nextIndex]?.focus();
  };

  const sectionLinks = [
    { id: 'settings-keys', label: 'Key check' },
    { id: 'settings-import', label: 'Import' },
    { id: 'settings-appearance', label: 'Appearance' },
    { id: 'settings-profile', label: 'Profile' },
    { id: 'settings-alerts', label: 'Alerts' },
    { id: 'settings-recommend', label: 'Recommended' },
    { id: 'settings-recap', label: 'Recap' },
    ...(desktopSettings ? [{ id: 'settings-tray', label: 'System tray' }] : []),
    { id: 'settings-backup', label: 'Backup' },
    { id: 'settings-recovery', label: 'Recovery' },
    { id: 'settings-updates', label: 'Updates' },
    ...(mode === 'demo' ? [{ id: 'settings-demo', label: 'Demo tools' }] : []),
  ];

  const jumpToSection = (id: string) => {
    const target = document.getElementById(id);
    if (!target) return;
    setActiveSection(id);
    const scroller = target.closest<HTMLElement>('.modal-body');
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    if (scroller) {
      const targetTop = target.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
      scroller.scrollTo?.({ top: Math.max(0, targetTop - 12), behavior: reduceMotion ? 'auto' : 'smooth' });
    }
    target.focus({ preventScroll: true });
  };

  useEffect(() => {
    if (!open || !initialSection || initialSection === 'settings-keys') return;
    const timer = window.setTimeout(() => jumpToSection(initialSection), 0);
    return () => window.clearTimeout(timer);
    // Only scroll when the dialog opens or the requested starting section changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialSection]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Your corner"
      subtitle="Make the watchlist feel like yours."
      footer={
        <div className="modal-foot-row">
          <button type="button" className="btn btn-quiet" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" form="settings-form" className="btn btn-primary" disabled={busy}>
            {busy ? <LoaderCircle size={17} className="spin" /> : null}
            {busy ? 'Saving…' : 'Save changes'}
          </button>
        </div>
      }
      nav={
        <nav className="settings-nav" aria-label="Settings sections">
          <div className="settings-nav-list">
            {sectionLinks.map((link) => (
              <button
                key={link.id}
                type="button"
                className={`settings-nav-item${activeSection === link.id ? ' is-active' : ''}`}
                aria-current={activeSection === link.id ? 'true' : undefined}
                onClick={() => jumpToSection(link.id)}
              >
                {link.label}
              </button>
            ))}
          </div>
        </nav>
      }
    >
      <form id="settings-form" className="settings-form" onSubmit={handleSave} noValidate>
        <TwitchKeyCheck meta={meta} id="settings-keys" tabIndex={-1} onRefreshMeta={onMetaRefresh} />
        <section id="settings-import" className="settings-section settings-import" tabIndex={-1}>
          <h3 className="settings-heading">
            <Download size={17} /> Import
          </h3>
          <p className="settings-copy">
            Bring your Twitch follows into your watchlist, or paste a list of channel names or links.
          </p>
          <div className="settings-actions">
            <button type="button" className="btn btn-soft" onClick={onOpenImport} disabled={busy}>
              <Download size={16} /> Import follows
            </button>
          </div>
        </section>
        <section id="settings-appearance" className="settings-section settings-appearance" tabIndex={-1}>
          <h3 className="settings-heading">
            <Palette size={17} /> Appearance
          </h3>
          <p className="settings-copy">Pick a color theme. It changes right away, and Save keeps it on your account.</p>
          <div className="theme-choices" role="radiogroup" aria-label="Color theme">
            {THEME_OPTIONS.map((option, index) => (
              <button
                type="button"
                key={option.id}
                role="radio"
                aria-checked={theme === option.id}
                aria-label={`${option.label}: ${option.description}`}
                title={option.description}
                tabIndex={theme === option.id ? 0 : -1}
                className={`theme-choice ${theme === option.id ? 'is-selected' : ''}`}
                onClick={() => {
                  setTheme(option.id);
                  onThemePreview(option.id);
                }}
                onKeyDown={(event) => handleThemeKeyDown(event, index)}
                disabled={busy}
              >
                <span
                  className={`theme-swatch ${option.id === SYSTEM_THEME ? 'theme-swatch-system' : ''}`}
                  data-theme={option.id === SYSTEM_THEME ? undefined : option.id}
                  aria-hidden="true"
                >
                  {(option.id === SYSTEM_THEME ? [SYSTEM_LIGHT_THEME, SYSTEM_DARK_THEME] : [option.id]).map((palette) => (
                    <span className="theme-swatch-pane" data-theme={palette} key={palette}>
                      <span className="theme-swatch-rail" />
                      <span className="theme-swatch-page">
                        <span className="theme-swatch-card">
                          <span className="theme-swatch-dot" />
                          <span className="theme-swatch-line" />
                        </span>
                      </span>
                    </span>
                  ))}
                </span>
                <span className="theme-choice-label">{option.label}</span>
                {theme === option.id && (
                  <span className="theme-choice-check" aria-hidden="true">
                    <Check size={12} />
                  </span>
                )}
              </button>
            ))}
          </div>
          <p className="settings-footnote" aria-live="polite">
            {theme === SYSTEM_THEME
              ? `System follows your device. This device is ${systemTheme === SYSTEM_DARK_THEME ? 'dark' : 'light'}, so System uses ${systemPaletteLabel}.`
              : 'Your theme is saved to your account and shown on every device.'}
          </p>
        </section>

        <section id="settings-profile" className="settings-section" tabIndex={-1}>
          <h3 className="settings-heading">
            <UserRound size={17} /> Profile
          </h3>
          <div className="profile-editor">
            <div className="profile-preview">
              <div className="avatar-ring avatar-ring-account avatar-ring-big">
                <img src={previewAvatar} alt="Your profile picture preview" className="avatar-72" />
              </div>
              <span>@{user.username}</span>
            </div>
            <div className="profile-fields">
              <label className="field">
                <span className="field-label">Display name</span>
                <input
                  type="text"
                  value={displayName}
                  onChange={(event) => setDisplayName(event.target.value)}
                  maxLength={40}
                  disabled={busy}
                />
              </label>
              <label className="field">
                <span className="field-label">Email (optional)</span>
                <input
                  type="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="you@example.com"
                  autoComplete="email"
                  autoCapitalize="none"
                  spellCheck={false}
                  maxLength={254}
                  disabled={busy}
                />
                <span className="settings-footnote">Optional. Used for password reset links when email reset is set up.</span>
              </label>
              <div>
                <span className="field-label">Profile picture</span>
                <AvatarPicker
                  name={displayName.trim() || user.displayName}
                  value={avatarSeed}
                  onChange={setAvatarSeed}
                  disabled={busy}
                />
              </div>
            </div>
          </div>
        </section>

        <section id="settings-alerts" className="settings-section" tabIndex={-1}>
          <h3 className="settings-heading">
            <BellRing size={17} /> Live alerts
          </h3>
          <p className="settings-copy">Choose who gets a little nudge when they go live. You can change this anytime.</p>
          <div className="alert-choices" role="radiogroup" aria-label="Who should trigger live alerts">
            {ALERT_CHOICES.map((choice) => {
              const Icon = choice.icon;
              return (
                <button
                  type="button"
                  key={choice.value}
                  role="radio"
                  aria-checked={alertMode === choice.value}
                  className={`alert-choice ${alertMode === choice.value ? 'is-selected' : ''}`}
                  onClick={() => setAlertMode(choice.value)}
                  disabled={busy}
                >
                  <span className="alert-choice-icon">
                    <Icon size={18} />
                  </span>
                  <span>
                    <strong>{choice.title}</strong>
                    <small>{choice.text}</small>
                  </span>
                </button>
              );
            })}
          </div>

          <div className={`switch-list ${alertsQuiet ? 'is-muted' : ''}`}>
            <label className="switch-row">
              <span className="switch-icon">
                <Volume2 size={18} />
              </span>
              <span className="switch-text">
                <strong>Play a soft chime</strong>
                <small>A gentle two-note sound when someone goes live.</small>
              </span>
              <input
                type="checkbox"
                className="switch-input"
                checked={soundEnabled}
                onChange={(event) => setSoundEnabled(event.target.checked)}
                disabled={busy || alertsQuiet}
              />
              <span className="switch-track" aria-hidden="true">
                <span className="switch-thumb" />
              </span>
            </label>

            <label className="switch-row">
              <span className="switch-icon">
                <Bell size={18} />
              </span>
              <span className="switch-text">
                <strong>Desktop notifications</strong>
                <small>
                  {permission === 'unsupported'
                    ? 'This browser does not offer desktop notifications. In-app alerts still show.'
                    : permission === 'denied'
                      ? 'Notifications are blocked in your browser settings. In-app alerts still show.'
                      : permission === 'granted'
                        ? 'Your system allows notifications from Hanging Out.'
                        : 'We will ask for permission the first time you save with this on.'}
                </small>
              </span>
              <input
                type="checkbox"
                className="switch-input"
                checked={notifyEnabled && !desktopBlocked}
                onChange={(event) => setNotifyEnabled(event.target.checked)}
                disabled={busy || alertsQuiet || desktopBlocked}
              />
              <span className="switch-track" aria-hidden="true">
                <span className="switch-thumb" />
              </span>
            </label>
          </div>
          <p className="settings-footnote">
            In-app alerts always appear when someone new goes live. The chime and desktop notification follow these
            switches.
          </p>
        </section>

        <section id="settings-recommend" className="settings-section settings-recommend" tabIndex={-1}>
          <h3 className="settings-heading">
            <Sparkles size={17} /> Recommended
          </h3>
          <p className="settings-copy">
            Choose when a live friend appears in the Recommended hangouts and Recommended lurks tabs. Each tab uses its own last time: hangouts use last hangout, and lurks use last lurk. Picks come from your watchlist only.
          </p>
          <div className="switch-list">
            <label className="switch-row">
              <span className="switch-icon">
                <Sparkles size={18} />
              </span>
              <span className="switch-text">
                <strong>Show Recommended cards</strong>
                <small>Turn it off to hide both suggestion lists. Your rules stay saved.</small>
              </span>
              <input
                type="checkbox"
                className="switch-input"
                name="recommendationsEnabled"
                checked={recommendationForm.enabled}
                onChange={(event) => updateRecommendationForm({ enabled: event.target.checked })}
                disabled={busy}
              />
              <span className="switch-track" aria-hidden="true">
                <span className="switch-thumb" />
              </span>
            </label>
            <label className="switch-row">
              <span className="switch-icon">
                <Clock3 size={18} />
              </span>
              <span className="switch-text">
                <strong>Include never-visited friends</strong>
                <small>Treat friends you have not watched or lurked on yet as overdue.</small>
              </span>
              <input
                type="checkbox"
                className="switch-input"
                name="recommendationIncludeNeverVisited"
                checked={recommendationForm.includeNeverVisited}
                onChange={(event) => updateRecommendationForm({ includeNeverVisited: event.target.checked })}
                disabled={busy}
              />
              <span className="switch-track" aria-hidden="true">
                <span className="switch-thumb" />
              </span>
            </label>
          </div>
          <div className="recommend-rules">
            <div className="field recommend-days">
              <label className="field-label" htmlFor="recommend-min-days">
                Visit cutoff (days)
              </label>
              <span className="input-suffix">
                <input
                  id="recommend-min-days"
                  name="recommendationMinDays"
                  type="number"
                  min={RECOMMENDATION_SETTING_LIMITS.minDays.min}
                  max={RECOMMENDATION_SETTING_LIMITS.minDays.max}
                  step={1}
                  value={recommendationForm.minDays}
                  onChange={(event) => updateRecommendationForm({ minDays: event.target.value })}
                  aria-describedby={
                    recommendationError ? 'recommend-days-hint recommend-error' : 'recommend-days-hint'
                  }
                  aria-invalid={recommendationError ? true : undefined}
                  disabled={busy}
                />
                <span aria-hidden="true">days</span>
              </span>
              <span className="field-hint" id="recommend-days-hint">
                Suggest friends you last visited or lurked on at least this many days ago.
              </span>
            </div>
            <fieldset className="recommend-window">
              <legend className="field-label">Live-length window</legend>
              <div className="recommend-window-row">
                <div className="recommend-percent">
                  <label className="recommend-percent-label" htmlFor="recommend-min-percent">
                    From
                  </label>
                  <span className="input-suffix">
                    <input
                      id="recommend-min-percent"
                      name="recommendationMinPercent"
                      type="number"
                      min={RECOMMENDATION_SETTING_LIMITS.percent.min}
                      max={RECOMMENDATION_SETTING_LIMITS.percent.max}
                      step={1}
                      value={recommendationForm.minPercent}
                      onChange={(event) => updateRecommendationForm({ minPercent: event.target.value })}
                      aria-label="From, percent of usual stream"
                      aria-describedby={
                        recommendationError ? 'recommend-window-hint recommend-error' : 'recommend-window-hint'
                      }
                      aria-invalid={recommendationError ? true : undefined}
                      disabled={busy}
                    />
                    <span aria-hidden="true">%</span>
                  </span>
                </div>
                <span className="recommend-window-to" aria-hidden="true">
                  to
                </span>
                <div className="recommend-percent">
                  <label className="recommend-percent-label" htmlFor="recommend-max-percent">
                    To
                  </label>
                  <span className="input-suffix">
                    <input
                      id="recommend-max-percent"
                      name="recommendationMaxPercent"
                      type="number"
                      min={RECOMMENDATION_SETTING_LIMITS.percent.min}
                      max={RECOMMENDATION_SETTING_LIMITS.percent.max}
                      step={1}
                      value={recommendationForm.maxPercent}
                      onChange={(event) => updateRecommendationForm({ maxPercent: event.target.value })}
                      aria-label="To, percent of usual stream"
                      aria-describedby={
                        recommendationError ? 'recommend-window-hint recommend-error' : 'recommend-window-hint'
                      }
                      aria-invalid={recommendationError ? true : undefined}
                      disabled={busy}
                    />
                    <span aria-hidden="true">%</span>
                  </span>
                </div>
              </div>
              <span className="field-hint" id="recommend-window-hint">
                Share of their usual stream length. For example, 80% to 120%.
              </span>
            </fieldset>
          </div>
          <p className="settings-footnote">
            Recommended only suggests live friends who fit these rules. Each list uses its own history (last hangout or last lurk).
            The current hangout and active lurks are never suggested.
          </p>
          {recommendationError && (
            <p className="form-error" id="recommend-error" role="alert">
              {recommendationError}
            </p>
          )}
        </section>

        <section id="settings-recap" className="settings-section settings-recap" tabIndex={-1}>
          <h3 className="settings-heading">
            <CalendarDays size={17} /> Weekly recap
          </h3>
          <p className="settings-copy">
            Choose what “this week” means in the recap and the hangout log. The log always keeps the last 60 days.
          </p>
          <div className="alert-choices" role="radiogroup" aria-label="Weekly recap range">
            <button
              type="button"
              role="radio"
              aria-checked={recapRange === 'rolling'}
              className={`alert-choice ${recapRange === 'rolling' ? 'is-selected' : ''}`}
              onClick={() => setRecapRange('rolling')}
              disabled={busy}
            >
              <span className="alert-choice-icon">
                <Clock3 size={18} />
              </span>
              <span>
                <strong>Last 7 days</strong>
                <small>A moving window that ends right now.</small>
              </span>
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={recapRange === 'calendar'}
              className={`alert-choice ${recapRange === 'calendar' ? 'is-selected' : ''}`}
              onClick={() => setRecapRange('calendar')}
              disabled={busy}
            >
              <span className="alert-choice-icon">
                <CalendarDays size={18} />
              </span>
              <span>
                <strong>Calendar week</strong>
                <small>Starts Monday at 00:00 UTC and ends Sunday.</small>
              </span>
            </button>
          </div>
        </section>

        {desktopSettings && (
          <section id="settings-tray" className="settings-section settings-info" tabIndex={-1}>
            <h3 className="settings-heading">
              <Monitor size={17} /> System tray
            </h3>
            <p className="settings-copy">
              Closing or minimizing the window hides Hanging Out in your system tray. Live alerts keep checking while it
              is tucked away, and desktop notifications still appear. Click the heart icon in the tray to bring it back,
              or choose Quit from its menu to exit fully.
            </p>
            <div className="switch-list">
              <label className="switch-row">
                <span className="switch-icon">
                  <Laptop size={18} />
                </span>
                <span className="switch-text">
                  <strong>Start with Windows</strong>
                  <small>Open at sign-in and wait quietly in the tray. Live alerts still arrive.</small>
                </span>
                <input
                  type="checkbox"
                  className="switch-input"
                  name="launchAtLogin"
                  checked={launchAtLogin}
                  onChange={(event) => setLaunchAtLogin(event.target.checked)}
                  disabled={busy}
                />
                <span className="switch-track" aria-hidden="true">
                  <span className="switch-thumb" />
                </span>
              </label>
            </div>
          </section>
        )}

        <section id="settings-backup" className="settings-section settings-backup" tabIndex={-1}>
          <h3 className="settings-heading">
            <Download size={17} /> Watchlist backup
          </h3>
          <p className="settings-copy">
            Save a copy of your watchlist, favorites and stream streaks, or restore one on this or another account.
            Restoring adds missing friends, keeps everyone already on your list, and restores streaks from the backup.
          </p>
          <div className="settings-actions">
            <button type="button" className="btn btn-soft" onClick={() => void handleExport()} disabled={backupBusy}>
              {backupBusy ? <LoaderCircle size={16} className="spin" /> : <Download size={16} />}
              {backupBusy ? 'Preparing…' : 'Back up watchlist'}
            </button>
            <button
              type="button"
              className="btn btn-soft"
              onClick={() => fileInputRef.current?.click()}
              disabled={restoreBusy}
            >
              {restoreBusy ? <LoaderCircle size={16} className="spin" /> : <Upload size={16} />}
              {restoreBusy ? 'Restoring…' : 'Restore from backup'}
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              className="sr-only"
              tabIndex={-1}
              aria-hidden="true"
              onChange={(event) => void handleRestoreFile(event)}
            />
          </div>
        </section>

        <section id="settings-recovery" className="settings-section settings-recovery" tabIndex={-1}>
          <h3 className="settings-heading">
            <KeyRound size={17} /> Recovery code
          </h3>
          <p className="settings-copy">
            Make a one-time code now. If you forget your password, or cannot get email, enter it on the sign-in screen to set a new one.
          </p>
          {recoveryCode ? (
            <div className="recovery-code-box">
              <code className="recovery-code">{recoveryCode}</code>
              <button type="button" className="btn btn-soft" onClick={() => void handleCopyCode()}>
                {codeCopied ? <Check size={16} /> : <Copy size={16} />}
                {codeCopied ? 'Copied' : 'Copy code'}
              </button>
              <p className="settings-footnote">
                This code shows only once. Keep it somewhere safe. Using it replaces your password and cancels this
                code.
              </p>
            </div>
          ) : (
            <div className="settings-actions">
              <button
                type="button"
                className="btn btn-soft"
                onClick={() => void handleRegenerateRecovery()}
                disabled={recoveryBusy}
              >
                {recoveryBusy ? <LoaderCircle size={16} className="spin" /> : <KeyRound size={16} />}
                {recoveryBusy ? 'Creating…' : user.hasRecoveryCode ? 'Create a new code' : 'Create recovery code'}
              </button>
              <span className="settings-inline-note">
                {user.hasRecoveryCode
                  ? 'A recovery code is ready for this account. A new code cancels the old one.'
                  : 'No recovery code yet.'}
              </span>
            </div>
          )}
        </section>

        <section id="settings-updates" className="settings-section settings-updates" tabIndex={-1}>
          <h3 className="settings-heading">
            <RefreshCw size={17} /> Updates
          </h3>
          <p className="settings-copy">Check for a newer version of Hanging Out.</p>
          <div className="settings-actions">
            <button
              type="button"
              className="btn btn-soft"
              onClick={() => void handleCheckUpdates()}
              disabled={updateBusy}
            >
              {updateBusy ? <LoaderCircle size={16} className="spin" /> : <RefreshCw size={16} />}
              {updateBusy ? 'Checking…' : 'Check for updates'}
            </button>
            {updateInfo && (
              <span className="update-status">
                {updateInfo.error
                  ? updateInfo.error
                  : updateInfo.updateAvailable
                    ? `Version ${updateInfo.latestVersion} is ready. You have ${updateInfo.currentVersion}.`
                    : `You are up to date. Version ${updateInfo.currentVersion}.`}
              </span>
            )}
            {updateError && (
              <span className="update-status is-error" role="alert">
                {updateError}
              </span>
            )}
          </div>
          {updateInfo?.updateAvailable && updateInfo.url && (
            <div className="update-ready">
              <a
                className="btn btn-primary"
                href={updateInfo.url}
                target="_blank"
                rel="noreferrer noopener"
                onClick={(event) => {
                  if (window.desktop?.openExternal) {
                    event.preventDefault();
                    window.desktop.openExternal(updateInfo.url!);
                  }
                }}
              >
                <Download size={16} /> Download update
              </a>
              {updateInfo.notes && <p className="update-notes">{updateInfo.notes}</p>}
            </div>
          )}
          <p className="settings-footnote">
            Updates install over your current copy and keep your watchlist, history and settings.
          </p>
        </section>

        {mode === 'demo' && (
          <section id="settings-demo" className="settings-section demo-tools" tabIndex={-1}>
            <h3 className="settings-heading">
              <Sparkles size={17} /> Demo tools
            </h3>
            <p className="settings-copy">
              Want to see an alert? Simulate live activity. A favorite goes live first when you use favorites-only
              alerts. Once everyone is live, the next click resets the demo.
            </p>
            <button type="button" className="btn btn-soft" onClick={() => void handleSimulate()} disabled={demoBusy}>
              {demoBusy ? <LoaderCircle size={17} className="spin" /> : <Sparkles size={17} />}
              {demoBusy ? 'Simulating…' : 'Simulate someone going live'}
            </button>
          </section>
        )}

        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
      </form>
    </Modal>
  );
}
