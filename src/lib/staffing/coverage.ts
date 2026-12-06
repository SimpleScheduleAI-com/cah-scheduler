/**
 * Which places on a shift are filled, and which are short, given the stored
 * roles of the people on it. Pure: no db, no clock.
 *
 * Covering order: RNs fill RN places. LVN places take LVNs first, then spare
 * RNs. CNA places take CNAs first, then spare LVNs, then spare RNs. Any-role
 * places take whoever is left, unknown roles included. A lower license never
 * fills a higher place.
 */
import { roleLabel } from "./labels";
import type { ShiftNeed } from "./need";

export interface RoleCounts {
  rn: number;
  lvn: number;
  cna: number;
  anyRole: number;
}

export interface Coverage {
  /** people present by stored role; `other` = unknown or missing role */
  have: { rn: number; lvn: number; cna: number; other: number };
  filled: RoleCounts;
  short: RoleCounts;
  shortTotal: number;
  /** places held by a higher license than the place needs */
  overQualified: number;
  /**
   * The same places by kind: which place was filled by which license. The
   * counts add up to `overQualified`. Absent from a payload built before it
   * existed; `overQualifiedLine` then falls back to the plain count.
   */
  overQualifiedBy: OverQualifiedBy[];
  /** people left over after every place is filled or cannot be filled */
  surplus: number;
}

/** One kind of higher-license cover: `count` places of `place` held by `by`. */
export interface OverQualifiedBy {
  /** The place's role ("any" for an any-role place; the walk never produces it today). */
  place: "LVN" | "CNA" | "any";
  by: "RN" | "LVN";
  count: number;
}

export function computeCoverage(
  roles: readonly string[],
  need: ShiftNeed,
): Coverage {
  const have = { rn: 0, lvn: 0, cna: 0, other: 0 };
  for (const role of roles) {
    if (role === "RN") have.rn++;
    else if (role === "LPN") have.lvn++;
    else if (role === "CNA") have.cna++;
    else have.other++;
  }

  let spareRn = have.rn;
  let spareLvn = have.lvn;
  let spareCna = have.cna;
  let overQualified = 0;

  // RN places: RNs only.
  const filledRn = Math.min(spareRn, need.rn);
  spareRn -= filledRn;

  // LVN places: LVNs first, then spare RNs.
  const lvnByLvn = Math.min(spareLvn, need.lvn);
  spareLvn -= lvnByLvn;
  const lvnByRn = Math.min(spareRn, need.lvn - lvnByLvn);
  spareRn -= lvnByRn;
  overQualified += lvnByRn;
  const overQualifiedBy: OverQualifiedBy[] = [];
  if (lvnByRn > 0)
    overQualifiedBy.push({ place: "LVN", by: "RN", count: lvnByRn });

  // CNA places: CNAs first, then spare LVNs, then spare RNs.
  const cnaByCna = Math.min(spareCna, need.cna);
  spareCna -= cnaByCna;
  const cnaByLvn = Math.min(spareLvn, need.cna - cnaByCna);
  spareLvn -= cnaByLvn;
  const cnaByRn = Math.min(spareRn, need.cna - cnaByCna - cnaByLvn);
  spareRn -= cnaByRn;
  overQualified += cnaByLvn + cnaByRn;
  if (cnaByLvn > 0)
    overQualifiedBy.push({ place: "CNA", by: "LVN", count: cnaByLvn });
  if (cnaByRn > 0)
    overQualifiedBy.push({ place: "CNA", by: "RN", count: cnaByRn });

  // Any-role places: whoever is left, unknown roles included.
  const left = spareRn + spareLvn + spareCna + have.other;
  const filledAny = Math.min(left, need.anyRole);

  const filled: RoleCounts = {
    rn: filledRn,
    lvn: lvnByLvn + lvnByRn,
    cna: cnaByCna + cnaByLvn + cnaByRn,
    anyRole: filledAny,
  };
  const short: RoleCounts = {
    rn: need.rn - filled.rn,
    lvn: need.lvn - filled.lvn,
    cna: need.cna - filled.cna,
    anyRole: need.anyRole - filled.anyRole,
  };

  return {
    have,
    filled,
    short,
    shortTotal: short.rn + short.lvn + short.cna + short.anyRole,
    overQualified,
    overQualifiedBy,
    surplus: left - filledAny,
  };
}

/** "2 RN, 1 LVN, 1 CNA" — zero counts omitted; any-role as "1 any role";
 *  all zero → "none" */
export function formatCounts(c: {
  rn: number;
  lvn: number;
  cna: number;
  anyRole?: number;
}): string {
  const parts: string[] = [];
  if (c.rn > 0) parts.push(`${c.rn} RN`);
  if (c.lvn > 0) parts.push(`${c.lvn} ${roleLabel("LPN")}`);
  if (c.cna > 0) parts.push(`${c.cna} CNA`);
  if (c.anyRole && c.anyRole > 0) parts.push(`${c.anyRole} any role`);
  return parts.length > 0 ? parts.join(", ") : "none";
}

/** "RN 1/2 · LVN 1/1 · CNA 1/1" for a typed need (roles with need 0 omitted,
 *  any-role shown as "Any 1/1"); "2/3 staff" for an untyped need */
export function formatCoverageLine(
  need: ShiftNeed,
  coverage: Coverage,
): string {
  const f = coverage.filled;
  if (!need.typed) {
    const filled = f.rn + f.lvn + f.cna + f.anyRole;
    return `${filled}/${need.total} staff`;
  }
  const parts: string[] = [];
  if (need.rn > 0) parts.push(`RN ${f.rn}/${need.rn}`);
  if (need.lvn > 0) parts.push(`${roleLabel("LPN")} ${f.lvn}/${need.lvn}`);
  if (need.cna > 0) parts.push(`CNA ${f.cna}/${need.cna}`);
  if (need.anyRole > 0) parts.push(`Any ${f.anyRole}/${need.anyRole}`);
  return parts.join(" · ");
}

/**
 * The line a shift card shows for places held by a higher license, in plain
 * words: "1 CNA place filled by an LVN", "2 LVN places filled by RNs"; several
 * kinds joined with "; ". Falls back to "N place(s) covered by a higher
 * license" when the detail is missing (an older payload). Null when none.
 */
export function overQualifiedLine(c: {
  overQualified?: number;
  overQualifiedBy?: OverQualifiedBy[];
}): string | null {
  const total = c.overQualified ?? 0;
  if (total <= 0) return null;
  const kinds = (c.overQualifiedBy ?? []).filter((k) => k.count > 0);
  if (kinds.length === 0)
    return total === 1
      ? `${total} place covered by a higher license`
      : `${total} places covered by a higher license`;
  const label = (r: string) => roleLabel(r === "LVN" ? "LPN" : r);
  return kinds
    .map((k) => {
      const places = k.count === 1 ? "place" : "places";
      const where = k.place === "any" ? places : `${label(k.place)} ${places}`;
      const who = k.count === 1 ? `an ${label(k.by)}` : `${label(k.by)}s`;
      return `${k.count} ${where} filled by ${who}`;
    })
    .join("; ");
}
