/**
 * Places on a shift: which one is short next, who may fill it, and whether a
 * change makes a shift's shortfall worse. Pure: no db, no clock.
 *
 * Roles are the stored ones ("RN", "LPN", "CNA"). A lower license never fills
 * a higher place; any-role places take anyone, unknown roles included.
 */
import { computeCoverage, type RoleCounts } from "./coverage";
import type { ShiftNeed } from "./need";

export type PlaceKind = "rn" | "lvn" | "cna" | "anyRole";

const PLACE_ORDER: readonly PlaceKind[] = ["rn", "lvn", "cna", "anyRole"];
const PLACE_RANK: Record<PlaceKind, number> = {
  rn: 3,
  lvn: 2,
  cna: 1,
  anyRole: 0,
};

/** RN 3, LPN 2, CNA 1, anything else 0. */
export function roleRank(role: string): number {
  if (role === "RN") return 3;
  if (role === "LPN") return 2;
  if (role === "CNA") return 1;
  return 0;
}

/** Highest short place first: rn, lvn, cna, anyRole. null when nothing is short. */
export function nextShortPlace(
  short: RoleCounts,
  skip?: ReadonlySet<PlaceKind>,
): PlaceKind | null {
  for (const place of PLACE_ORDER) {
    if (short[place] > 0 && !skip?.has(place)) return place;
  }
  return null;
}

/** rn: RN. lvn: RN or LPN. cna: RN, LPN or CNA. anyRole: anyone, unknown roles included. */
export function canFillPlace(role: string, place: PlaceKind): boolean {
  if (place === "anyRole") return true;
  return roleRank(role) >= PLACE_RANK[place] && roleRank(role) > 0;
}

/** License steps above what the place needs. rn/lvn/cna: roleRank(role) − rank of the place
 *  (never negative). anyRole: max(0, roleRank(role) − 1), so a CNA is the cheapest fit. */
export function overRank(role: string, place: PlaceKind): number {
  if (place === "anyRole") return Math.max(0, roleRank(role) - 1);
  return Math.max(0, roleRank(role) - PLACE_RANK[place]);
}

/** true when shortTotal for `after` is greater than for `before`. */
export function worsensShortfall(
  before: readonly string[],
  after: readonly string[],
  need: ShiftNeed,
): boolean {
  return (
    computeCoverage(after, need).shortTotal >
    computeCoverage(before, need).shortTotal
  );
}
