export interface LurkEntry {
  login: string;
  startedAt: string;
}
export type LurkSlots = [LurkEntry | null, LurkEntry | null];
export const MAX_LURKS: number;
export const MAX_LURKS_WITH_HANGOUT: number;
export function normalizeLurks(raw: unknown): LurkSlots;
export function activeLurkCount(lurks: unknown): number;
export function lurkCapacity(hasHangout: boolean, activeCount: number): number;
export type LurkSlotPlan =
  | { lurks: LurkSlots; error?: undefined }
  | { lurks?: undefined; error: 'invalid-slot' | 'empty-slot' | 'replace-required' };
export function lurkSlotsForHangout(lurks: unknown, login: string, replaceSlot?: number | null): LurkSlotPlan;
