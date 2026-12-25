/** Screens at or below this width use the stacked layout and move Recommended above the main list. */
export const NARROW_RAIL_MAX_WIDTH_PX = 960;
export const NARROW_RAIL_QUERY = `(max-width: ${NARROW_RAIL_MAX_WIDTH_PX}px)`;

/** Up to this width the side columns use slightly narrower defaults. */
const COMPACT_LAYOUT_MAX_WIDTH_PX = 1180;

export const LEFT_COLUMN_WIDTH = Object.freeze({
  desktopDefault: 276,
  compactDefault: 252,
  min: 252,
  max: 420,
});

export const RIGHT_COLUMN_WIDTH = Object.freeze({
  desktopDefault: 292,
  compactDefault: 256,
  min: 256,
  max: 460,
});

/** The side columns may shrink toward their minimums, but the main list keeps at least this much room. */
export const MIN_WORKSPACE_WIDTH_PX = 450;

export const SIDE_COLUMN_STORAGE_KEY = 'hanging-out:side-column-widths:v1';

const SIDE_COLUMNS = [
  ['left', LEFT_COLUMN_WIDTH],
  ['right', RIGHT_COLUMN_WIDTH],
];

function clampNumber(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/** Reads saved column widths, dropping broken values and clamping the rest to the allowed range. */
export function normalizeSidePrefs(raw) {
  const next = {};
  if (!raw || typeof raw !== 'object') return next;
  for (const [key, spec] of SIDE_COLUMNS) {
    const value = raw[key];
    if (typeof value === 'number' && Number.isFinite(value)) {
      next[key] = clampNumber(Math.round(value), spec.min, spec.max);
    }
  }
  return next;
}

/**
 * Turns the saved side-column preferences into widths that fit the current viewport.
 * When the window is too small for both columns, both give up room in proportion to how
 * far they sit above their minimums, so the main list keeps a minimum width.
 */
export function computeSideLayout(viewportWidth, prefs = {}) {
  const width = Number.isFinite(viewportWidth) && viewportWidth > 0 ? viewportWidth : 1440;
  const compact = width <= COMPACT_LAYOUT_MAX_WIDTH_PX;
  const defaults = {
    left: compact ? LEFT_COLUMN_WIDTH.compactDefault : LEFT_COLUMN_WIDTH.desktopDefault,
    right: compact ? RIGHT_COLUMN_WIDTH.compactDefault : RIGHT_COLUMN_WIDTH.desktopDefault,
  };
  const saved = normalizeSidePrefs(prefs);
  let left = saved.left ?? defaults.left;
  let right = saved.right ?? defaults.right;

  const budget = Math.max(
    LEFT_COLUMN_WIDTH.min + RIGHT_COLUMN_WIDTH.min,
    width - MIN_WORKSPACE_WIDTH_PX,
  );
  const excess = left + right - budget;
  if (excess > 0) {
    const leftRoom = left - LEFT_COLUMN_WIDTH.min;
    const rightRoom = right - RIGHT_COLUMN_WIDTH.min;
    const totalRoom = leftRoom + rightRoom;
    if (totalRoom > 0) {
      const leftCut = Math.min(leftRoom, Math.ceil((excess * leftRoom) / totalRoom));
      const rightCut = Math.min(rightRoom, excess - leftCut);
      left -= leftCut;
      right -= rightCut;
      const remainder = excess - leftCut - rightCut;
      if (remainder > 0) left = Math.max(LEFT_COLUMN_WIDTH.min, left - remainder);
    }
  }

  return {
    left,
    right,
    maxLeft: Math.max(
      LEFT_COLUMN_WIDTH.min,
      Math.min(LEFT_COLUMN_WIDTH.max, width - right - MIN_WORKSPACE_WIDTH_PX),
    ),
    maxRight: Math.max(
      RIGHT_COLUMN_WIDTH.min,
      Math.min(RIGHT_COLUMN_WIDTH.max, width - left - MIN_WORKSPACE_WIDTH_PX),
    ),
  };
}
