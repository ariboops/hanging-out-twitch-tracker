export type RecapRange = 'rolling' | 'calendar';

export interface HistoryEntry {
  type: 'hangout' | 'visit';
  login: string;
  at: string;
}

export interface WeeklySummary {
  hangouts: number;
  friendsVisited: number;
}

export interface WeeklyWrap extends WeeklySummary {
  topFriend: string | null;
  newFriend: string | null;
  streakDays: number;
  range: RecapRange;
  startsAt: string;
}

export interface HistoryLogEntry {
  type: 'hangout' | 'visit';
  login: string;
  at: string;
}

export const RECAP_WINDOW_DAYS: number;
export const RECAP_WINDOW_MS: number;
export const HISTORY_RETENTION_DAYS: number;
export const HISTORY_RETENTION_MS: number;
export const HISTORY_LIMIT: number;
export const RECAP_RANGES: readonly RecapRange[];

export function normalizeRecapRange(value: unknown): RecapRange;
export function recapWindowStart(now?: number, range?: unknown): number;
export function summarizeHistory(history: unknown, now?: number, range?: unknown): WeeklySummary;
export function weeklyWrap(history: unknown, now?: number, options?: { range?: unknown }): WeeklyWrap;
export function historyLog(history: unknown, options?: { now?: number; limit?: number }): HistoryLogEntry[];
export function appendHistory(history: unknown, event: unknown, now?: number): HistoryEntry[];
