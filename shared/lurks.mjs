// Lurk slots shared by the server and the UI.
export const MAX_LURKS = 2;
export const MAX_LURKS_WITH_HANGOUT = 1;

/** Return two clean lurk slots, ignoring malformed entries and duplicate streamers. */
export function normalizeLurks(raw) {
  const slots = [null, null];
  if (!Array.isArray(raw)) return slots;
  for (let index = 0; index < MAX_LURKS; index += 1) {
    const entry = raw[index];
    if (!entry || typeof entry !== 'object') continue;
    if (typeof entry.login !== 'string' || !entry.login) continue;
    if (typeof entry.startedAt !== 'string' || !Number.isFinite(Date.parse(entry.startedAt))) continue;
    if (slots.some((slot) => slot?.login === entry.login)) continue;
    slots[index] = { login: entry.login, startedAt: entry.startedAt };
  }
  return slots;
}

export function activeLurkCount(lurks) {
  return normalizeLurks(lurks).filter(Boolean).length;
}

/** How many more lurks can start with or without a hangout. */
export function lurkCapacity(hasHangout, activeCount) {
  const limit = hasHangout ? MAX_LURKS_WITH_HANGOUT : MAX_LURKS;
  return Math.max(0, limit - activeCount);
}

/** Slots after starting a hangout on `login`, optionally replacing one lurk slot. */
export function lurkSlotsForHangout(lurks, login, replaceSlot = null) {
  const next = normalizeLurks(lurks).map((lurk) => (lurk ? { ...lurk } : null));
  if (replaceSlot !== null && replaceSlot !== undefined) {
    if (replaceSlot !== 1 && replaceSlot !== 2) return { error: 'invalid-slot' };
    if (!next[replaceSlot - 1]) return { error: 'empty-slot' };
    next[replaceSlot - 1] = null;
  }
  // Switching from lurking on this streamer to hanging out frees their lurk slot first.
  const lurkIndex = next.findIndex((lurk) => lurk?.login === login);
  if (lurkIndex >= 0) next[lurkIndex] = null;
  if (next.filter(Boolean).length > MAX_LURKS_WITH_HANGOUT) return { error: 'replace-required' };
  return { lurks: next };
}
