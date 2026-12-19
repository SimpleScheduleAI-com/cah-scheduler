/**
 * The fillable-gap oracle of fillable-gaps-bound.test.ts, shared with the
 * stress probes: it reads the hard-rule gate (passesHardRules) and the shared
 * coverage and charge tests directly, never the final fill (fillOpenGaps).
 */
/**
 * The oracle: for the written schedule and each stored option, the open
 * places, charge duties and supervisor duties that some person could legally
 * take. Uses the module registry of the run just made.
 */
export async function fillableAfterGeneration(scheduleId: string) {
  const dbMod = await import("@/db");
  const schema = await import("@/db/schema");
  const { eq } = await import("drizzle-orm");
  const { db } = dbMod;
  const { buildSchedulerContext } = await import("@/lib/engine/scheduler");
  const { passesHardRules, isICUUnit } =
    await import("@/lib/engine/scheduler/eligibility");
  const { buildStateFrom } =
    await import("@/lib/engine/scheduler/understaffed");
  const { shiftNeed } = await import("@/lib/staffing/need");
  const { computeCoverage } = await import("@/lib/staffing/coverage");
  const { canFillPlace } = await import("@/lib/staffing/places");
  const { canBeCharge, canSupervise } =
    await import("@/lib/staffing/qualifications");
  const { isWorkingStatus } = await import("@/lib/staffing/load");
  type Draft = import("@/lib/engine/scheduler/types").AssignmentDraft;

  const ctx = buildSchedulerContext(scheduleId);
  const ownShift = (id: string) => ctx.shiftMap.has(id);
  type Pair = { shiftId: string; staffId: string; isChargeNurse: boolean };
  const toDrafts = (pairs: Pair[]): Draft[] =>
    pairs
      .filter((p) => ownShift(p.shiftId))
      .map((p) => {
        const s = ctx.shiftMap.get(p.shiftId)!;
        return {
          shiftId: s.id,
          staffId: p.staffId,
          date: s.date,
          shiftType: s.shiftType,
          startTime: s.startTime,
          endTime: s.endTime,
          durationHours: s.durationHours,
          unit: s.unit,
          isChargeNurse: p.isChargeNurse,
          isOvertime: false,
          isFloat: false,
          floatFromUnit: null,
        };
      });

  const where = (s: { date: string; shiftType: string }) =>
    `${s.date} ${s.shiftType}`;
  const who = (s: { firstName: string; lastName: string }) =>
    `${s.firstName} ${s.lastName}`;
  const fillable = (list: Draft[]): string[] => {
    const state = buildStateFrom(list, ctx.priorAssignments);
    const found: string[] = [];
    for (const shift of ctx.shifts) {
      const onShift = list.filter((a) => a.shiftId === shift.id);
      const onIds = new Set(onShift.map((a) => a.staffId));
      const staffOn = onShift.map((a) => ctx.staffMap.get(a.staffId));
      const free = ctx.staffList.filter((s) => s.isActive && !onIds.has(s.id));
      const legal = (s: (typeof free)[number], giveWay: boolean) =>
        passesHardRules(s, shift, state, ctx, {
          personalConsecutiveGivesWay: giveWay,
        });
      const chargeOk = onShift.some(
        (a) => a.isChargeNurse && canBeCharge(ctx.staffMap.get(a.staffId)),
      );
      if (shift.requiresChargeNurse && !chargeOk) {
        if (staffOn.some((s) => canBeCharge(s)))
          found.push(`${where(shift)} charge: a nurse on it may be charge`);
        const taker = free.find((s) => canBeCharge(s) && legal(s, true));
        if (taker) found.push(`${where(shift)} charge: ${who(taker)}`);
      }
      if (
        isICUUnit(shift.unit) &&
        onShift.length > 0 &&
        !staffOn.some((s) => canSupervise(s))
      ) {
        const taker = free.find((s) => canSupervise(s) && legal(s, true));
        if (taker) found.push(`${where(shift)} supervisor: ${who(taker)}`);
      }
      if (shift.countsTowardStaffing === false) continue;
      const need = shiftNeed(shift, { unitConfig: ctx.unitConfig });
      const { short } = computeCoverage(
        staffOn.map((s) => s?.role ?? ""),
        need,
      );
      for (const place of ["rn", "lvn", "cna", "anyRole"] as const) {
        if ((short[place] ?? 0) <= 0) continue;
        const taker = free.find(
          (s) => canFillPlace(s.role, place) && legal(s, false),
        );
        if (taker) found.push(`${where(shift)} ${place} place: ${who(taker)}`);
      }
    }
    return found;
  };

  const written = db
    .select()
    .from(schema.assignment)
    .where(eq(schema.assignment.scheduleId, scheduleId))
    .all()
    .filter((a) => isWorkingStatus(a.status));
  const options = db
    .select()
    .from(schema.scenario)
    .where(eq(schema.scenario.scheduleId, scheduleId))
    .all();
  return {
    written: fillable(toDrafts(written)),
    options: options.map((o) => ({
      name: o.name,
      fillable: fillable(toDrafts((o.assignmentSnapshot ?? []) as Pair[])),
    })),
  };
}
