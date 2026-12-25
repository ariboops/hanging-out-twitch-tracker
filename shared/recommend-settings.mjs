// Recommendation settings shared by the API, the frontend and tests.

export const DEFAULT_RECOMMENDATION_SETTINGS = Object.freeze({
  enabled: true,
  minDays: 7,
  minPercent: 80,
  maxPercent: 120,
  includeNeverVisited: true,
});

export const RECOMMENDATION_SETTING_LIMITS = Object.freeze({
  minDays: Object.freeze({ min: 1, max: 365 }),
  percent: Object.freeze({ min: 1, max: 300 }),
});

function wholeNumberInRange(value, fallback, { min, max }) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < min || number > max) return fallback;
  return number;
}

/** Fill in missing or invalid saved values so legacy accounts get the defaults. */
export function normalizeRecommendationSettings(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const defaults = DEFAULT_RECOMMENDATION_SETTINGS;
  const minDays = wholeNumberInRange(source.minDays, defaults.minDays, RECOMMENDATION_SETTING_LIMITS.minDays);
  let minPercent = wholeNumberInRange(source.minPercent, defaults.minPercent, RECOMMENDATION_SETTING_LIMITS.percent);
  let maxPercent = wholeNumberInRange(source.maxPercent, defaults.maxPercent, RECOMMENDATION_SETTING_LIMITS.percent);
  if (minPercent >= maxPercent) {
    minPercent = defaults.minPercent;
    maxPercent = defaults.maxPercent;
  }
  return {
    enabled: source.enabled !== false,
    minDays,
    minPercent,
    maxPercent,
    includeNeverVisited: source.includeNeverVisited !== false,
  };
}

/** Validate the numeric rules shared by the Settings form and the API. */
export function recommendationRuleError({ minDays, minPercent, maxPercent }) {
  const dayLimits = RECOMMENDATION_SETTING_LIMITS.minDays;
  if (!Number.isInteger(minDays) || minDays < dayLimits.min || minDays > dayLimits.max) {
    return `Visit cutoff must be a whole number from ${dayLimits.min} to ${dayLimits.max} days.`;
  }
  const percentLimits = RECOMMENDATION_SETTING_LIMITS.percent;
  if (
    !Number.isInteger(minPercent) ||
    minPercent < percentLimits.min ||
    minPercent > percentLimits.max ||
    !Number.isInteger(maxPercent) ||
    maxPercent < percentLimits.min ||
    maxPercent > percentLimits.max
  ) {
    return `Live-length window must use whole numbers from ${percentLimits.min} to ${percentLimits.max} percent.`;
  }
  if (minPercent >= maxPercent) {
    return 'The low end of the live-length window must be below the high end.';
  }
  return null;
}

/** Validate a partial recommendation PATCH body against the saved settings. */
export function validateRecommendationSettingsPatch(input, current) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { error: 'Recommendation settings must be an object.' };
  }
  const next = { ...normalizeRecommendationSettings(current) };
  if ('enabled' in input) {
    if (typeof input.enabled !== 'boolean') {
      return { error: 'recommendations.enabled must be true or false.' };
    }
    next.enabled = input.enabled;
  }
  if ('includeNeverVisited' in input) {
    if (typeof input.includeNeverVisited !== 'boolean') {
      return { error: 'recommendations.includeNeverVisited must be true or false.' };
    }
    next.includeNeverVisited = input.includeNeverVisited;
  }
  for (const key of ['minDays', 'minPercent', 'maxPercent']) {
    if (key in input) next[key] = input[key];
  }
  const error = recommendationRuleError(next);
  if (error) return { error };
  return { settings: next };
}
