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

const INITIAL_AVATAR_LABELS = [
  'Peach initials',
  'Grape initials',
  'Lagoon initials',
  'Sunset initials',
  'Orchid initials',
  'Sky initials',
  'Rose initials',
  'Indigo initials',
];

const AVATAR_CHARACTERS = [
  {
    id: 'cozy-cat',
    label: 'Cozy Cat',
    colors: ['#ffd8a8', '#ff9e7a'],
    decor: `<circle cx="105" cy="21" r="25" fill="rgba(255,255,255,0.23)"/><circle cx="17" cy="107" r="18" fill="rgba(255,255,255,0.16)"/>`,
    art: `<path d="M37 55 31 23l27 15Z" fill="#fff3e4" stroke="#4a303b" stroke-width="4" stroke-linejoin="round"/>
      <path d="M91 55 97 23 70 38Z" fill="#fff3e4" stroke="#4a303b" stroke-width="4" stroke-linejoin="round"/>
      <path d="M38 41 36 31l10 6Z" fill="#ffb3bd"/>
      <path d="M90 41 92 31 82 37Z" fill="#ffb3bd"/>
      <ellipse cx="64" cy="73" rx="35" ry="31" fill="#fff3e4" stroke="#4a303b" stroke-width="4"/>
      <path d="M64 49v8M55 51l2 7M73 51l-2 7" fill="none" stroke="#f09a6c" stroke-width="4" stroke-linecap="round"/>
      <path d="M45 71q5-6 10 0M73 71q5-6 10 0" fill="none" stroke="#4a303b" stroke-width="4" stroke-linecap="round"/>
      <path d="m60 80 4 4 4-4Z" fill="#ff7f96"/>
      <path d="M64 84q-4 5-8 2M64 84q4 5 8 2" fill="none" stroke="#4a303b" stroke-width="3.5" stroke-linecap="round"/>
      <path d="M29 77 17 73M28 85 16 87M99 77 111 73M100 85 112 87" fill="none" stroke="#4a303b" stroke-width="3" stroke-linecap="round"/>
      <circle cx="44" cy="86" r="5" fill="#ffb0b8" opacity="0.8"/><circle cx="84" cy="86" r="5" fill="#ffb0b8" opacity="0.8"/>`,
  },
  {
    id: 'happy-frog',
    label: 'Happy Frog',
    colors: ['#c8f7c5', '#63c98f'],
    decor: `<circle cx="105" cy="25" r="22" fill="rgba(255,255,255,0.25)"/><circle cx="19" cy="101" r="16" fill="rgba(255,255,255,0.12)"/>`,
    art: `<circle cx="41" cy="43" r="16" fill="#8fe07d" stroke="#284f3f" stroke-width="4"/>
      <circle cx="87" cy="43" r="16" fill="#8fe07d" stroke="#284f3f" stroke-width="4"/>
      <path d="M25 75c0-23 17-37 39-37s39 14 39 37c0 22-16 34-39 34S25 97 25 75Z" fill="#8fe07d" stroke="#284f3f" stroke-width="4" stroke-linejoin="round"/>
      <circle cx="41" cy="43" r="9.5" fill="#fffdf4"/>
      <circle cx="87" cy="43" r="9.5" fill="#fffdf4"/>
      <circle cx="43" cy="45" r="4.5" fill="#284f3f"/><circle cx="85" cy="45" r="4.5" fill="#284f3f"/>
      <circle cx="44.5" cy="43" r="1.6" fill="#fff"/><circle cx="86.5" cy="43" r="1.6" fill="#fff"/>
      <path d="M43 71q21 22 42 0" fill="none" stroke="#284f3f" stroke-width="4.5" stroke-linecap="round"/>
      <circle cx="35" cy="77" r="6" fill="#ff9fae" opacity="0.75"/><circle cx="93" cy="77" r="6" fill="#ff9fae" opacity="0.75"/>
      <path d="M55 96q9 4 18 0" fill="none" stroke="#284f3f" stroke-width="3.5" stroke-linecap="round" opacity="0.35"/>`,
  },
  {
    id: 'sleepy-ghost',
    label: 'Sleepy Ghost',
    colors: ['#c7c8ff', '#8c7df2'],
    decor: `<path d="m24 33 2.3 5.6 5.7 2.4-5.7 2.4L24 49l-2.3-5.6L16 41l5.7-2.4Z" fill="#fff" opacity="0.9"/>
      <path d="m103 26 1.8 4.4 4.2 1.8-4.2 1.8-1.8 4.4-1.8-4.4-4.2-1.8 4.2-1.8Z" fill="#fff" opacity="0.8"/>
      <circle cx="106" cy="92" r="4" fill="#fff" opacity="0.35"/>
      <circle cx="21" cy="88" r="3" fill="#fff" opacity="0.35"/>`,
    art: `<path d="M34 84V56c0-17 13-28 30-28s30 11 30 28v28l-10-5-10 6-10-6-10 6-10-6-10 5Z" fill="#fbf8ff" stroke="#40355e" stroke-width="4" stroke-linejoin="round"/>
      <path d="M46 61q5 5 10 0M72 61q5 5 10 0" fill="none" stroke="#40355e" stroke-width="4" stroke-linecap="round"/>
      <ellipse cx="64" cy="72" rx="4.5" ry="5.5" fill="#58447d"/>
      <circle cx="41" cy="72" r="5.5" fill="#ffb1cd" opacity="0.8"/><circle cx="87" cy="72" r="5.5" fill="#ffb1cd" opacity="0.8"/>`,
  },
  {
    id: 'star-buddy',
    label: 'Star Buddy',
    colors: ['#4a46a6', '#7a5cf0'],
    decor: `<path d="m25 27 2 5 5 2-5 2-2 5-2-5-5-2 5-2Z" fill="#fff7c2" opacity="0.9"/>
      <path d="m103 80 2 5 5 2-5 2-2 5-2-5-5-2 5-2Z" fill="#fff7c2" opacity="0.8"/>
      <circle cx="105" cy="28" r="3" fill="#fff" opacity="0.5"/>
      <circle cx="22" cy="96" r="3" fill="#fff" opacity="0.45"/>`,
    art: `<path d="M64 23 75.2 49.6 103.9 52 82.1 70.9 88.7 99 64 84 39.3 99 45.9 70.9 24.1 52 52.8 49.6Z" fill="#ffd95a" stroke="#3f2d5c" stroke-width="4" stroke-linejoin="round"/>
      <path d="M48 45q6-7 14-9" fill="none" stroke="#fff" stroke-width="3.5" stroke-linecap="round" opacity="0.55"/>
      <circle cx="53" cy="63" r="4" fill="#3f2d5c"/><circle cx="75" cy="63" r="4" fill="#3f2d5c"/>
      <circle cx="54.5" cy="61.5" r="1.5" fill="#fff"/><circle cx="76.5" cy="61.5" r="1.5" fill="#fff"/>
      <path d="M55 72q9 8 18 0" fill="none" stroke="#3f2d5c" stroke-width="3.5" stroke-linecap="round"/>
      <ellipse cx="44" cy="71" rx="5.5" ry="3.5" fill="#ff9d7a" opacity="0.85"/><ellipse cx="84" cy="71" rx="5.5" ry="3.5" fill="#ff9d7a" opacity="0.85"/>`,
  },
  {
    id: 'mushroom-pal',
    label: 'Mushroom Pal',
    colors: ['#ffc2dc', '#f27fa8'],
    decor: `<circle cx="104" cy="23" r="23" fill="rgba(255,255,255,0.22)"/><circle cx="18" cy="105" r="17" fill="rgba(255,255,255,0.14)"/>
      <path d="m22 43 2 5 5 2-5 2-2 5-2-5-5-2 5-2Z" fill="#fff" opacity="0.8"/>`,
    art: `<path d="M43 68h42v24c0 11-9 18-21 18s-21-7-21-18Z" fill="#fff4e2" stroke="#4b2e41" stroke-width="4" stroke-linejoin="round"/>
      <path d="M21 68c1-25 20-42 43-42s42 17 43 42c0 6-5 9-11 9H32c-6 0-11-3-11-9Z" fill="#ff5e74" stroke="#4b2e41" stroke-width="4" stroke-linejoin="round"/>
      <circle cx="44" cy="47" r="6.5" fill="#fff7ec"/><circle cx="74" cy="38" r="7.5" fill="#fff7ec"/>
      <circle cx="91" cy="54" r="5" fill="#fff7ec"/><circle cx="60" cy="57" r="4.5" fill="#fff7ec"/>
      <circle cx="34" cy="59" r="3.5" fill="#fff7ec"/>
      <circle cx="54" cy="87" r="3.5" fill="#4b2e41"/><circle cx="74" cy="87" r="3.5" fill="#4b2e41"/>
      <circle cx="55.2" cy="85.8" r="1.2" fill="#fff"/><circle cx="75.2" cy="85.8" r="1.2" fill="#fff"/>
      <path d="M58 94q6 5 12 0" fill="none" stroke="#4b2e41" stroke-width="3.5" stroke-linecap="round"/>
      <ellipse cx="45" cy="94" rx="5" ry="3" fill="#ff9db3" opacity="0.85"/><ellipse cx="83" cy="94" rx="5" ry="3" fill="#ff9db3" opacity="0.85"/>`,
  },
  {
    id: 'tiny-robot',
    label: 'Tiny Robot',
    colors: ['#aee9ff', '#5e8cf5'],
    decor: `<circle cx="104" cy="24" r="24" fill="rgba(255,255,255,0.24)"/><circle cx="18" cy="103" r="17" fill="rgba(255,255,255,0.14)"/>
      <circle cx="23" cy="36" r="3" fill="#fff" opacity="0.7"/><circle cx="105" cy="75" r="2.5" fill="#fff" opacity="0.6"/>`,
    art: `<path d="M64 34V20" fill="none" stroke="#2f3a5c" stroke-width="4" stroke-linecap="round"/>
      <circle cx="64" cy="15" r="6" fill="#ffd166" stroke="#2f3a5c" stroke-width="3.5"/>
      <rect x="17" y="53" width="13" height="22" rx="6.5" fill="#ffd166" stroke="#2f3a5c" stroke-width="4"/>
      <rect x="98" y="53" width="13" height="22" rx="6.5" fill="#ffd166" stroke="#2f3a5c" stroke-width="4"/>
      <rect x="27" y="33" width="74" height="60" rx="19" fill="#eef7ff" stroke="#2f3a5c" stroke-width="4"/>
      <rect x="37" y="45" width="54" height="35" rx="12" fill="#2f3a5c"/>
      <path d="M44 51q4-2 8-2" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" opacity="0.25"/>
      <circle cx="52" cy="61" r="5" fill="#8ff5ff"/><circle cx="76" cy="61" r="5" fill="#8ff5ff"/>
      <circle cx="53.5" cy="59.5" r="1.5" fill="#fff"/><circle cx="77.5" cy="59.5" r="1.5" fill="#fff"/>
      <path d="M56 70q8 6 16 0" fill="none" stroke="#8ff5ff" stroke-width="3.5" stroke-linecap="round"/>
      <rect x="44" y="96" width="40" height="18" rx="8" fill="#ffd166" stroke="#2f3a5c" stroke-width="4"/>
      <path d="M64 109c-4-3-6-5-6-8a3 3 0 0 1 6-1 3 3 0 0 1 6 1c0 3-2 5-6 8Z" fill="#ff6f91"/>`,
  },
  {
    id: 'space-alien',
    label: 'Space Alien',
    colors: ['#c9a6ff', '#6d5bd0'],
    decor: `<path d="m25 30 2.2 5.4 5.8 2.2-5.8 2.2L25 45l-2.2-5.4L17 37.4l5.8-2.2Z" fill="#fff7c2" opacity="0.9"/>
      <path d="m103 76 2.2 5.4 5.8 2.2-5.8 2.2-2.2 5.4-2.2-5.4-5.8-2.2 5.8-2.2Z" fill="#fff7c2" opacity="0.8"/>
      <circle cx="102" cy="35" r="3" fill="#fff" opacity="0.5"/>
      <circle cx="22" cy="90" r="3" fill="#fff" opacity="0.45"/>`,
    art: `<path d="M47 39 39 23M81 39 89 23" fill="none" stroke="#2c3e33" stroke-width="4" stroke-linecap="round"/>
      <circle cx="39" cy="20" r="5" fill="#ffe36e" stroke="#2c3e33" stroke-width="3.5"/>
      <circle cx="89" cy="20" r="5" fill="#ffe36e" stroke="#2c3e33" stroke-width="3.5"/>
      <path d="M29 70c0-23 14-38 35-38s35 15 35 38c0 18-15 29-35 29S29 88 29 70Z" fill="#b9ed7b" stroke="#2c3e33" stroke-width="4" stroke-linejoin="round"/>
      <ellipse cx="49" cy="68" rx="8.5" ry="10.5" fill="#2b263d"/><ellipse cx="79" cy="68" rx="8.5" ry="10.5" fill="#2b263d"/>
      <circle cx="46" cy="64" r="2.5" fill="#fff"/><circle cx="76" cy="64" r="2.5" fill="#fff"/>
      <path d="M56 83q8 7 16 0" fill="none" stroke="#2c3e33" stroke-width="3.5" stroke-linecap="round"/>
      <circle cx="38" cy="79" r="4.5" fill="#ff9cc1" opacity="0.85"/><circle cx="90" cy="79" r="4.5" fill="#ff9cc1" opacity="0.85"/>`,
  },
  {
    id: 'moon-bunny',
    label: 'Moon Bunny',
    colors: ['#ffd2e9', '#a695f4'],
    decor: `<path d="m102 27 2.2 5.4 5.8 2.2-5.8 2.2-2.2 5.4-2.2-5.4-5.8-2.2 5.8-2.2Z" fill="#fff" opacity="0.9"/>
      <path d="m22 76 2 5 5 2-5 2-2 5-2-5-5-2 5-2Z" fill="#fff" opacity="0.8"/>
      <circle cx="103" cy="92" r="3" fill="#fff" opacity="0.45"/><circle cx="20" cy="34" r="3" fill="#fff" opacity="0.45"/>`,
    art: `<ellipse cx="47" cy="38" rx="10" ry="24" transform="rotate(-8 47 38)" fill="#fff8fc" stroke="#4a3555" stroke-width="4"/>
      <ellipse cx="81" cy="38" rx="10" ry="24" transform="rotate(8 81 38)" fill="#fff8fc" stroke="#4a3555" stroke-width="4"/>
      <ellipse cx="47" cy="39" rx="4.2" ry="14" transform="rotate(-8 47 39)" fill="#ffc2dc"/>
      <ellipse cx="81" cy="39" rx="4.2" ry="14" transform="rotate(8 81 39)" fill="#ffc2dc"/>
      <ellipse cx="64" cy="76" rx="33" ry="29" fill="#fff8fc" stroke="#4a3555" stroke-width="4"/>
      <ellipse cx="51" cy="75" rx="4.5" ry="5.5" fill="#4a3555"/><ellipse cx="77" cy="75" rx="4.5" ry="5.5" fill="#4a3555"/>
      <circle cx="49.8" cy="73.2" r="1.5" fill="#fff"/><circle cx="75.8" cy="73.2" r="1.5" fill="#fff"/>
      <path d="M60 82h8l-4 4Z" fill="#ff7f9f"/>
      <path d="M64 86q-4 5-8 2M64 86q4 5 8 2" fill="none" stroke="#4a3555" stroke-width="3" stroke-linecap="round"/>
      <ellipse cx="41" cy="84" rx="5.5" ry="3.5" fill="#ffb0c8" opacity="0.85"/><ellipse cx="87" cy="84" rx="5.5" ry="3.5" fill="#ffb0c8" opacity="0.85"/>`,
  },
];

export const AVATAR_OPTIONS = [
  ...AVATAR_PALETTES.map((_, seed) => ({
    seed,
    id: `initials-${seed}`,
    kind: 'initials',
    label: INITIAL_AVATAR_LABELS[seed],
  })),
  ...AVATAR_CHARACTERS.map((character, index) => ({
    seed: AVATAR_PALETTES.length + index,
    id: character.id,
    kind: 'character',
    label: character.label,
  })),
];

export const AVATAR_SEED_COUNT = AVATAR_OPTIONS.length;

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

function normalizeSeed(seed) {
  const numericSeed = Number(seed);
  return Number.isFinite(numericSeed)
    ? ((Math.trunc(numericSeed) % AVATAR_SEED_COUNT) + AVATAR_SEED_COUNT) % AVATAR_SEED_COUNT
    : 0;
}

function avatarSvg(from, to, body) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128">
    <defs>
      <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="${from}"/>
        <stop offset="1" stop-color="${to}"/>
      </linearGradient>
    </defs>
    <rect width="128" height="128" rx="64" fill="url(#g)"/>
    ${body}
  </svg>`;
}

/** Build a small, friendly SVG avatar as a data URL. Works in Node and browsers. */
export function makeAvatar(name, seed = 0) {
  const cleanSeed = normalizeSeed(seed);
  if (cleanSeed < AVATAR_PALETTES.length) {
    const [from, to] = AVATAR_PALETTES[cleanSeed];
    const displayName = String(name || '?').trim() || '?';
    const initials = displayName
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0] || '')
      .join('')
      .toUpperCase();
    const body = `<circle cx="103" cy="25" r="31" fill="rgba(255,255,255,0.16)"/>
    <circle cx="20" cy="107" r="25" fill="rgba(255,255,255,0.12)"/>
    <text x="64" y="68" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="${initials.length > 1 ? 46 : 56}" font-weight="700" fill="#ffffff">${escapeXml(initials)}</text>`;
    return `data:image/svg+xml;base64,${encodeBase64(avatarSvg(from, to, body))}`;
  }
  const character = AVATAR_CHARACTERS[cleanSeed - AVATAR_PALETTES.length];
  const [from, to] = character.colors;
  return `data:image/svg+xml;base64,${encodeBase64(avatarSvg(from, to, `${character.decor}\n    ${character.art}`))}`;
}
