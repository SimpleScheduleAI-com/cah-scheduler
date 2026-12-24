/**
 * What of a staff record the fairness figures are counted from (1.37.0). Every
 * change of a record is logged with these fields before and after, so that an
 * option made earlier can say that its figures are no longer today's
 * (scenarios/changed-since.ts). Pure, no database.
 */
import type { staff, staffPreferences } from "@/db/schema";

type StaffRow = typeof staff.$inferSelect;
type PreferencesRow = typeof staffPreferences.$inferSelect;

/** The last two decide who can be charge nurse or supervisor, which the cards give as a reason. */
const STAFF_FIELDS = [
  "role",
  "employmentType",
  "fte",
  "homeUnit",
  "crossTrainedUnits",
  "weekendExempt",
  "hireDate",
  "isActive",
  "isChargeNurseQualified",
  "icuCompetencyLevel",
] as const;
export type FigureFields = Pick<StaffRow, (typeof STAFF_FIELDS)[number]>;

const PREFERENCE_FIELDS = [
  "preferredShift",
  "preferredDaysOff",
  "avoidWeekends",
] as const;
export type FigurePreferences = Pick<
  PreferencesRow,
  (typeof PREFERENCE_FIELDS)[number]
>;

const pick = <T extends object, K extends keyof T>(
  row: T,
  keys: readonly K[],
): Pick<T, K> => Object.fromEntries(keys.map((k) => [k, row[k]])) as Pick<T, K>;

export const figureFieldsOf = (s: StaffRow): FigureFields =>
  pick(s, STAFF_FIELDS);

/** With none stored, the same as a row that asks for nothing. */
export const figurePreferencesOf = (
  p: PreferencesRow | null | undefined,
): FigurePreferences =>
  p
    ? pick(p, PREFERENCE_FIELDS)
    : { preferredShift: "any", preferredDaysOff: [], avoidWeekends: false };

/** The fields as an entry of the change log holds them; null for an entry written before 1.37.0. */
export function loggedFigureFields(
  state: Record<string, unknown> | null | undefined,
): FigureFields | null {
  return state && STAFF_FIELDS.every((k) => k in state)
    ? pick(state as FigureFields, STAFF_FIELDS)
    : null;
}

/** Whether two logged states differ; the order of the keys does not matter. */
export const differs = (a: unknown, b: unknown): boolean =>
  stable(a) !== stable(b);
const stable = (v: unknown): string =>
  JSON.stringify(v, (_, x) =>
    x && typeof x === "object" && !Array.isArray(x)
      ? Object.fromEntries(
          Object.entries(x).sort(([a], [b]) => a.localeCompare(b)),
        )
      : x,
  );
