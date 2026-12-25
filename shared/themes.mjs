export const PALETTE_THEME_IDS = ['lavender', 'sage', 'ocean', 'sunset', 'midnight'];
export const SYSTEM_THEME = 'system';
export const THEME_IDS = [SYSTEM_THEME, ...PALETTE_THEME_IDS];
export const DEFAULT_THEME = 'lavender';
export const SYSTEM_LIGHT_THEME = 'lavender';
export const SYSTEM_DARK_THEME = 'midnight';
export const THEME_CACHE_KEY = 'hanging-out:theme:v1';

const PALETTE_OPTIONS = [
  {
    id: 'lavender',
    label: 'Lavender',
    description: 'Warm cream and soft purple.',
    themeColor: '#221a32',
    backgroundColor: '#f7f2ed',
  },
  {
    id: 'sage',
    label: 'Sage',
    description: 'Calm ivory and leaf green.',
    themeColor: '#1b2d25',
    backgroundColor: '#f2f5ec',
  },
  {
    id: 'ocean',
    label: 'Ocean',
    description: 'Cool mist and clear blue.',
    themeColor: '#11263a',
    backgroundColor: '#eef3f8',
  },
  {
    id: 'sunset',
    label: 'Sunset',
    description: 'Soft peach and warm coral.',
    themeColor: '#321a27',
    backgroundColor: '#fbf1e9',
  },
  {
    id: 'midnight',
    label: 'Midnight',
    description: 'Dark indigo for low light.',
    themeColor: '#0e0b16',
    backgroundColor: '#121019',
  },
];

export const THEME_OPTIONS = [
  {
    id: SYSTEM_THEME,
    label: 'System',
    description: "Match your device's light or dark setting.",
  },
  ...PALETTE_OPTIONS,
];

export function normalizeTheme(value) {
  return typeof value === 'string' && THEME_IDS.includes(value) ? value : DEFAULT_THEME;
}

/** Turn a saved theme choice into the color palette that should be shown right now. */
export function resolveTheme(value, prefersDark = false) {
  const preference = normalizeTheme(value);
  if (preference === SYSTEM_THEME) return prefersDark ? SYSTEM_DARK_THEME : SYSTEM_LIGHT_THEME;
  return preference;
}

function paletteOption(value) {
  const id = PALETTE_THEME_IDS.includes(value) ? value : DEFAULT_THEME;
  return PALETTE_OPTIONS.find((option) => option.id === id) ?? PALETTE_OPTIONS[0];
}

/** Browser toolbar color for a resolved palette theme. Resolve System before calling this. */
export function themeColor(value) {
  return paletteOption(value).themeColor;
}

/** Native desktop window background for a resolved palette theme. Resolve System before calling this. */
export function themeBackground(value) {
  return paletteOption(value).backgroundColor;
}
