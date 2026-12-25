import { makeAvatar } from '../../shared/avatars.mjs';

export { AVATAR_OPTIONS, AVATAR_PALETTES, AVATAR_SEED_COUNT, makeAvatar } from '../../shared/avatars.mjs';

/** Swap a broken remote avatar for the generated fallback once. */
export function applyAvatarFallback(image: HTMLImageElement, displayName: string, seed: number): void {
  if (image.dataset.fallback === '1') return;
  image.dataset.fallback = '1';
  image.src = makeAvatar(displayName, seed);
}
