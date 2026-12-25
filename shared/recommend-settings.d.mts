export interface RecommendationSettings {
  enabled: boolean;
  minDays: number;
  minPercent: number;
  maxPercent: number;
  includeNeverVisited: boolean;
}

export type RecommendationSettingsInput = Partial<RecommendationSettings> | null | undefined;

export const DEFAULT_RECOMMENDATION_SETTINGS: Readonly<RecommendationSettings>;

export const RECOMMENDATION_SETTING_LIMITS: {
  readonly minDays: { readonly min: number; readonly max: number };
  readonly percent: { readonly min: number; readonly max: number };
};

export function normalizeRecommendationSettings(raw?: RecommendationSettingsInput): RecommendationSettings;

export function recommendationRuleError(values: {
  minDays: unknown;
  minPercent: unknown;
  maxPercent: unknown;
}): string | null;

export type RecommendationSettingsPatchResult =
  | { settings: RecommendationSettings; error?: undefined }
  | { settings?: undefined; error: string };

export function validateRecommendationSettingsPatch(
  input: unknown,
  current?: RecommendationSettingsInput,
): RecommendationSettingsPatchResult;
