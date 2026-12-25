import * as wording from "@/lib/scenarios/variant-wording";

/** What the manager sees of a schedule: who works what, and the cards' words. */
export async function seenSchedule(scheduleId: string) {
  const { db } = await import("@/db");
  const s = await import("@/db/schema");
  const { eq } = await import("drizzle-orm");
  const names = new Map(
    db
      .select()
      .from(s.staff)
      .all()
      .map((p) => [p.id, `${p.firstName} ${p.lastName}`]),
  );
  const shifts = new Map(
    db
      .select({
        id: s.shift.id,
        date: s.shift.date,
        name: s.shiftDefinition.name,
      })
      .from(s.shift)
      .innerJoin(
        s.shiftDefinition,
        eq(s.shift.shiftDefinitionId, s.shiftDefinition.id),
      )
      .all()
      .map((x) => [x.id, `${x.date} ${x.name}`]),
  );
  type Pair = { shiftId: string; staffId: string; isChargeNurse: boolean };
  const pairs = (list: Pair[]) =>
    list
      .map(
        (a) =>
          `${shifts.get(a.shiftId)} ${names.get(a.staffId)}${a.isChargeNurse ? " (charge)" : ""}`,
      )
      .sort();
  const stored = db
    .select()
    .from(s.assignment)
    .where(eq(s.assignment.scheduleId, scheduleId))
    .all() as Pair[];
  const { GET } = await import("@/app/api/scenarios/route");
  const rows = await (
    await GET(
      new Request(`http://localhost/api/scenarios?scheduleId=${scheduleId}`),
    )
  ).json();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const cards = rows.map((row: any) => {
    const f = row.fairnessFigures;
    const n = row.figureNames;
    return {
      name: row.name,
      offered: row.offered,
      cost: row.estimatedCost,
      saving: row.costDifferenceFromFairness,
      pairs: pairs(row.assignmentSnapshot),
      words: [
        row.description,
        wording.overtimeLine(f, n),
        wording.preferencesLine(f, n),
        wording.weekendRunsLine(f, n),
        wording.weekendLimitLine(f, n),
        wording.weekendShareWords(f["weekendShare"], n, "generated"),
        wording.holidayShareWords(f["holidayShare"], n, "generated"),
        wording.costCheckLine(row),
        wording.pastContractNote(f, n),
        wording.extraHoursNote(f, n),
      ],
    };
  });
  return { schedule: pairs(stored), cards };
}

/** Three ICU nurses on leave for the whole period: the ICU then borrows Med-Surg nurses. */
export async function icuNursesOnLeave(period: { start: string; end: string }) {
  const { db } = await import("@/db");
  const s = await import("@/db/schema");
  const { and, eq } = await import("drizzle-orm");
  const nurses = db
    .select()
    .from(s.staff)
    .where(and(eq(s.staff.homeUnit, "ICU"), eq(s.staff.role, "RN")))
    .all()
    .sort((a, b) => a.lastName.localeCompare(b.lastName));
  for (const p of nurses.slice(0, 3))
    db.insert(s.staffLeave)
      .values({
        staffId: p.id,
        leaveType: "vacation",
        startDate: period.start,
        endDate: period.end,
        status: "approved",
        approvedAt: new Date().toISOString(),
      })
      .run();
}
