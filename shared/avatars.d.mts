export interface AvatarOption {
  readonly seed: number;
  readonly id: string;
  readonly kind: 'initials' | 'character';
  readonly label: string;
}

export const AVATAR_PALETTES: readonly (readonly [string, string])[];
export const AVATAR_OPTIONS: readonly AvatarOption[];
export const AVATAR_SEED_COUNT: number;
export function makeAvatar(name: string, seed?: number): string;
