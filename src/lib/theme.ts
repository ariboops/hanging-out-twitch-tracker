import { useSyncExternalStore } from 'react';
import {
  DEFAULT_THEME,
  THEME_CACHE_KEY,
  normalizeTheme,
  themeBackground,
  themeColor,
} from '../../shared/themes.mjs';
import type { PaletteThemeId, ThemeId } from '../../shared/themes.mjs';
import { useMediaQuery } from './useMediaQuery';

const PREFERS_DARK_QUERY = '(prefers-color-scheme: dark)';

export function readCachedTheme(): ThemeId {
  if (typeof window === 'undefined') return DEFAULT_THEME;
  try {
    return normalizeTheme(window.localStorage.getItem(THEME_CACHE_KEY));
  } catch {
    return DEFAULT_THEME;
  }
}

function mediaPrefersDarkScheme(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia(PREFERS_DARK_QUERY).matches
  );
}

function readDesktopSystemTheme(): boolean | null {
  if (typeof window === 'undefined') return null;
  const value = window.desktop?.getSystemTheme?.();
  return typeof value === 'boolean' ? value : null;
}

function noop() {}

function readServerSystemTheme(): null {
  return null;
}

function subscribeDesktopSystemTheme(onStoreChange: () => void): () => void {
  if (typeof window === 'undefined') return noop;
  const unsubscribe = window.desktop?.onSystemThemeChange?.(() => onStoreChange());
  return typeof unsubscribe === 'function' ? unsubscribe : noop;
}

/** Prefer Electron's synchronous native snapshot so first paint works even when the media query is stale. */
export function prefersDarkScheme(): boolean {
  return readDesktopSystemTheme() ?? mediaPrefersDarkScheme();
}

/** Follow the browser media query, with Electron's native preload snapshot taking priority. */
export function usePrefersDarkScheme(): boolean {
  const mediaDark = useMediaQuery(PREFERS_DARK_QUERY);
  const nativeDark = useSyncExternalStore(subscribeDesktopSystemTheme, readDesktopSystemTheme, readServerSystemTheme);
  return nativeDark ?? mediaDark;
}

/** Apply a resolved palette to the document, the browser toolbar color, and the desktop window. */
export function applyTheme(theme: PaletteThemeId): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.theme = theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', themeColor(theme));
  if (typeof window !== 'undefined') window.desktop?.setWindowBackground?.(themeBackground(theme));
}
