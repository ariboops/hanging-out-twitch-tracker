export const NICKNAME_MAX: number;

export function normalizeNickname(value: unknown): string;

export function streamerLabel(streamer: {
  displayName?: string | null;
  nickname?: string | null;
}): string;
