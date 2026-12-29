import type { RecommendationSettings } from '../shared/recommend-settings.mjs';
import type { ThemeId } from '../shared/themes.mjs';

export type { RecommendationSettings } from '../shared/recommend-settings.mjs';
export type { ThemeId } from '../shared/themes.mjs';

export type AlertMode = 'off' | 'favorites' | 'all';
export type AppMode = 'demo' | 'twitch';
export type RecapRange = 'rolling' | 'calendar';

export interface User {
  id: string;
  username: string;
  displayName: string;
  email: string | null;
  avatarSeed: number;
  avatarUrl: string;
  alertMode: AlertMode;
  soundEnabled: boolean;
  notifyEnabled: boolean;
  recommendations: RecommendationSettings;
  recapRange: RecapRange;
  theme: ThemeId;
  launchAtLogin: boolean;
  hasRecoveryCode: boolean;
  createdAt: string;
}

export interface Streamer {
  login: string;
  displayName: string;
  nickname: string | null;
  avatarUrl: string;
  isLive: boolean;
  liveStartedAt: string | null;
  liveTitle: string | null;
  gameName: string | null;
  viewerCount: number;
  avgSeconds: number | null;
  avgSamples: number;
  avgStartMinute: number | null;
  avgStartSamples: number;
  favorite: boolean;
  addedAt: string;
  lastVisitedAt: string | null;
  streamStreak: number;
  streamStreakBest: number;
}

export interface Hangout {
  login: string;
  startedAt: string;
}

export interface UndoState {
  label: string;
}

export interface WeeklyRecap {
  hangouts: number;
  friendsVisited: number;
  topFriend?: string | null;
  newFriend?: string | null;
  range?: RecapRange;
  startsAt?: string;
}

export interface HistoryEvent {
  type: 'hangout' | 'visit';
  login: string;
  at: string;
}

export interface HistoryPayload {
  wrap: WeeklyRecap;
  events: HistoryEvent[];
  retentionDays?: number;
}

export interface UpdateInfo {
  configured: boolean;
  currentVersion: string;
  latestVersion?: string;
  url?: string;
  notes?: string;
  updateAvailable: boolean;
  error?: string;
}

export interface JumpRequest {
  login: string;
  id: number;
}

export interface LiveSyncState {
  lastSyncedAt: string | null;
  failed: boolean;
}

export interface WatchlistPayload {
  streamers: Streamer[];
  hangout: Hangout | null;
  user: User;
  weeklyRecap: WeeklyRecap;
  mode: AppMode;
  liveSync: LiveSyncState | null;
  undo: UndoState | null;
}

export interface Meta {
  mode: AppMode;
  twitchConfigured: boolean;
  demoAvailable: boolean;
  desktop: boolean;
  emailResetAvailable: boolean;
  callbackUrl: string;
  configFile?: string | null;
}

export interface ImportResult extends WatchlistPayload {
  added: string[];
  skipped: string[];
}

export interface DemoResult extends WatchlistPayload {
  toggled: { login: string; displayName: string; wentLive: boolean } | null;
}

export interface WatchResult {
  streamer: Streamer;
  hangout: Hangout;
  statement: string;
  undo: UndoState | null;
  weeklyRecap: WeeklyRecap;
}

export interface StreamerResult {
  streamer: Streamer;
  undo: UndoState | null;
}

export interface VisitResult extends StreamerResult {
  weeklyRecap: WeeklyRecap;
}

export interface HangoutEndResult {
  hangout: null;
  undo: UndoState | null;
}

export interface UndoResult extends WatchlistPayload {
  undone: true;
  undoneLabel: string;
}

export type ToastTone = 'info' | 'success' | 'error' | 'live';

export interface ToastItem {
  id: number;
  message: string;
  tone: ToastTone;
  action?: { label: string; onClick: () => void };
}

export type ColumnKey = 'streamer' | 'live' | 'average' | 'visited' | 'actions';

declare global {
  interface Window {
    desktop?: {
      isDesktop: boolean;
      notify?: (payload: { title: string; body: string }) => void;
      setLaunchAtLogin?: (enabled: boolean) => void;
      openExternal?: (url: string) => void;
      getSystemTheme?: () => boolean | null;
      onSystemThemeChange?: (callback: (isDark: boolean) => void) => () => void;
      setWindowBackground?: (color: string) => void;
    };
  }
}
