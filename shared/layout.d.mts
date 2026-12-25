export const NARROW_RAIL_MAX_WIDTH_PX: number;
export const NARROW_RAIL_QUERY: string;
export interface SideColumnSpec {
  readonly desktopDefault: number;
  readonly compactDefault: number;
  readonly min: number;
  readonly max: number;
}
export const LEFT_COLUMN_WIDTH: SideColumnSpec;
export const RIGHT_COLUMN_WIDTH: SideColumnSpec;
export const MIN_WORKSPACE_WIDTH_PX: number;
export const SIDE_COLUMN_STORAGE_KEY: string;
export interface SideColumnPrefs {
  left?: number;
  right?: number;
}
export interface SideColumnLayout {
  left: number;
  right: number;
  maxLeft: number;
  maxRight: number;
}
export function normalizeSidePrefs(raw: unknown): SideColumnPrefs;
export function computeSideLayout(viewportWidth: number, prefs?: SideColumnPrefs): SideColumnLayout;
