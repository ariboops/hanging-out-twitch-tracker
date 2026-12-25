export const AVATAR_PALETTES = [
  ['#ff9a76', '#ff5f7e'],
  ['#6d5dfc', '#b06ab3'],
  ['#2bb6a3', '#3a86ff'],
  ['#f39a2b', '#f25f5c'],
  ['#8e6cef', '#ff6fae'],
  ['#3f8efc', '#38c9b4'],
  ['#e85d8f', '#f79d65'],
  ['#5b6cf9', '#8f5df1'],
];

export const AVATAR_SEED_COUNT = AVATAR_PALETTES.length;

function escapeXml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function encodeBase64(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** Build a small, friendly SVG avatar as a data URL. Works in Node and browsers. */
export function makeAvatar(name, seed = 0) {
  const numericSeed = Number(seed);
  const cleanSeed = Number.isFinite(numericSeed)
    ? ((Math.trunc(numericSeed) % AVATAR_SEED_COUNT) + AVATAR_SEED_COUNT) % AVATAR_SEED_COUNT
    : 0;
  const [from, to] = AVATAR_PALETTES[cleanSeed];
  const displayName = String(name || '?').trim() || '?';
  const initials = displayName
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0] || '')
    .join('')
    .toUpperCase();
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128">
    <defs>
      <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="${from}"/>
        <stop offset="1" stop-color="${to}"/>
      </linearGradient>
    </defs>
    <rect width="128" height="128" rx="64" fill="url(#g)"/>
    <circle cx="103" cy="25" r="31" fill="rgba(255,255,255,0.16)"/>
    <circle cx="20" cy="107" r="25" fill="rgba(255,255,255,0.12)"/>
    <text x="64" y="68" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="${initials.length > 1 ? 46 : 56}" font-weight="700" fill="#ffffff">${escapeXml(initials)}</text>
  </svg>`;
  return `data:image/svg+xml;base64,${encodeBase64(svg)}`;
}
