export interface StreamStreakState {
  current: number;
  best: number;
  lastStreamAt: string | null;
}

export function normalizeStreamStreak(value: unknown): StreamStreakState;
export function watchLiveStream(state: unknown, streamStartedAt: unknown): StreamStreakState;
export function missLiveStream(state: unknown, streamStartedAt: unknown): StreamStreakState;
export function resetStreamStreak(state: unknown): StreamStreakState;
export function validateStreakCounts(
  current: unknown,
  best: unknown,
): { current: number; best: number } | { error: string };
export function editStreamStreak(
  state: unknown,
  current: number,
  best: number,
  fallbackStreamAt?: unknown,
): StreamStreakState;
