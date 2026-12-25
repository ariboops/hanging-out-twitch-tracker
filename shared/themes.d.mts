export type PaletteThemeId = 'lavender' | 'sage' | 'ocean' | 'sunset' | 'midnight';
export type ThemeId = PaletteThemeId | 'system';
export interface ThemeOption {
  id: ThemeId;
  label: string;
  description: string;
  themeColor?: string;
  backgroundColor?: string;
}
export const PALETTE_THEME_IDS: PaletteThemeId[];
export const SYSTEM_THEME: 'system';
export const THEME_IDS: ThemeId[];
export const DEFAULT_THEME: PaletteThemeId;
export const SYSTEM_LIGHT_THEME: PaletteThemeId;
export const SYSTEM_DARK_THEME: PaletteThemeId;
export const THEME_CACHE_KEY: string;
export const THEME_OPTIONS: ThemeOption[];
export function normalizeTheme(value: unknown): ThemeId;
export function resolveTheme(value: unknown, prefersDark?: boolean): PaletteThemeId;
export function themeColor(value: unknown): string;
export function themeBackground(value: unknown): string;
