/**
 * Follow-ups to the one place check (1.32.4): an open shift is posted only for a
 * place that is really empty, a replacement who leaves somebody without
 * supervision carries a caution (never a refusal), an open shift nobody could
 * take comes back when somebody can, and an empty list or a refused hand says why.
 */
import { describe, it, expect, vi } from "vitest";
import { useSwapDatabase } from "../helpers/swap-world";
import { useSwapClock } from "../helpers/swap-flow";
import { WRITE_PATHS, day, fillWorld } from "../helpers/fill-world";

vi.setConfig({ testTimeout: 60_000 });
useSwapDatabase();

const ICU = { homeUnit: "ICU" };
type World = Awaited<ReturnType<typeof fillWorld>>;

const managerList = async () => {
  const { GET } = await import("@/app/api/open-shifts/route");
  return (await GET()).json();
};
const nurseBoard = async (staffId: string) => {
  const { GET } = await import("@/app/api/my/open-shifts/route");
  const res = await GET(
    new Request("http://localhost/api/my/open-shifts", {
      headers: { "x-staff-id": staffId },
    }),
  );
  return (await res.json()) as { id: string }[];
};
const candidates = async (w: World, assignmentId: string) => {
  const { shiftId, staffId } = w.assignmentRow(assignmentId);
  const { findCandidatesForShift } =
    await import("@/lib/coverage/find-candidates");
  return (await findCandidatesForShift(shiftId, staffId, Infinity)).candidates;
};
const setOpenShift = (
  w: World,
  id: string,
  over: Partial<typeof w.schema.openShift.$inferInsert>,
) =>
  w.db
    .update(w.schema.openShift)
    .set(over)
    .where(w.eq(w.schema.openShift.id, id))
    .run();
const openShiftOf = (w: World, id: string) =>
  w.db
    .select()
    .from(w.schema.openShift)
    .where(w.eq(w.schema.openShift.id, id))
    .get()!;

describe("POST /api/open-shifts: only a place that is really empty", () => {
  const setup = async () => {
    const w = await fillWorld();
    for (const id of ["out", "ann", "bea"]) w.person(id);
    const place = w.put("out", day(4));
    const { shiftId } = w.assignmentRow(place);
    const refused = async (status: number, staffId = "out") => {
      const before = w.snapshot();
      const res = await w.createOpenShift({
        shiftId,
        originalStaffId: staffId,
        reason: "other",
      });
      expect([res.status, typeof res.body.error]).toEqual([status, "string"]);
      expect(w.snapshot()).toEqual(before);
    };
    return { w, place, refused };
  };

  it("is refused while her callout is open and after it was filled", async () => {
    const { w, place, refused } = await setup();
    const c = w.calloutRow(place);
    await refused(409);
    expect((await w.fillBy("callout", c, "ann")).status).toBe(200);
    await refused(409);
  });

  it("is refused after the open shift for the place was filled", async () => {
    const { w, place, refused } = await setup();
    const o = w.openShiftRow(place);
    expect((await w.fillBy("approve", o, "ann")).status).toBe(200);
    await refused(409);
  });

  it("is refused for a nurse who was never on the shift", async () => {
    const { refused } = await setup();
    await refused(400, "bea");
    await refused(400, "nobody");
  });
});

describe("the nurse who left was the shift's supervisor", () => {
  const TWO =
    "two Test (Level 2) would have no Level 4 or above RN on this shift.";
  const ONE = "one Test (Level 1) would have no Level 5 nurse on this shift.";

  const icuWorld = async () => {
    const w = await fillWorld();
    w.person("out", { ...ICU, icuCompetencyLevel: 4 });
    w.person("two", { ...ICU, icuCompetencyLevel: 2 });
    w.person("three", { ...ICU, icuCompetencyLevel: 3 });
    w.person("four", { ...ICU, icuCompetencyLevel: 4 });
    const place = w.put("out", day(4), "icu-day");
    w.put("two", day(4), "icu-day");
    return { w, place };
  };

  it("both lists say who is left alone, for the nurse who does not solve it", async () => {
    const { w, place } = await icuWorld();
    const { shiftId } = w.assignmentRow(place);
    const open = await candidates(w, place);
    const of = (id: string) => open.find((c) => c.staffId === id)!;
    expect(of("three").cautions).toContain(TWO);
    expect(of("four").cautions).not.toContain(TWO);
    expect(open.at(-1)!.staffId).toBe("agency");
    expect(of("agency").cautions.join(" ")).toContain("Level 4 or above RN");

    const callouts = await w.calloutList(shiftId, "out");
    const inCallouts = (id: string) => callouts.find((c) => c.staffId === id)!;
    expect(inCallouts("three").cautions).toContain(TWO);
    expect(inCallouts("three").isEligible).toBe(true);
    expect(inCallouts("four").cautions).not.toContain(TWO);
  });

  it.each(WRITE_PATHS)(
    "%s: the fill is accepted and its answer carries the caution",
    async (path) => {
      const { w, place } = await icuWorld();
      const res = await w.fillBy(path, w.vacate(path, place), "three");
      expect(res.status).toBe(200);
      expect(res.body.cautions).toEqual([TWO]);
    },
  );

  it("no caution when she restores supervision, when another Level 4 RN stays, or when the nurse who left was no supervisor", async () => {
    const { w, place } = await icuWorld();
    const good = await w.fillBy("callout", w.vacate("callout", place), "four");
    expect(good.body.cautions).toEqual([]);

    const second = w.put("out", day(6), "icu-day");
    w.put("two", day(6), "icu-day");
    w.put("four", day(6), "icu-day");
    const three = (await candidates(w, second)).find(
      (c) => c.staffId === "three",
    )!;
    expect(three.cautions).not.toContain(TWO);

    w.person("plain", { ...ICU, icuCompetencyLevel: 3 });
    const third = w.put("plain", day(12), "icu-day");
    w.put("two", day(12), "icu-day");
    for (const c of await candidates(w, third))
      expect(c.cautions).not.toContain(TWO);
  });

  it("a Level 1 nurse left without her Level 5 preceptor, in any unit", async () => {
    const w = await fillWorld();
    w.person("out", { icuCompetencyLevel: 5 });
    w.person("one", { icuCompetencyLevel: 1 });
    w.person("four", { icuCompetencyLevel: 4 });
    w.person("five", { icuCompetencyLevel: 5 });
    const place = w.put("out", day(4));
    w.put("one", day(4));
    const list = await candidates(w, place);
    expect(list.find((c) => c.staffId === "four")!.cautions).toContain(ONE);
    expect(list.find((c) => c.staffId === "five")!.cautions).not.toContain(ONE);
  });

  it("restoring supervision decides only between equal scores, never past agency-last or overtime", async () => {
    const { byCostOrder } = await import("@/lib/coverage/scoring");
    const c = { agency: false, overtime: false, score: 50, leftAlone: 0 };
    const alone = { ...c, leftAlone: 1 };
    expect(byCostOrder(c, alone)).toBeLessThan(0);
    expect(byCostOrder(alone, c)).toBeGreaterThan(0);
    expect(byCostOrder({ ...alone, score: 51 }, c)).toBeLessThan(0);
    expect(byCostOrder(alone, { ...c, overtime: true })).toBeLessThan(0);
    expect(byCostOrder(alone, { ...c, agency: true })).toBeLessThan(0);
  });
});

describe("a Level 1 nurse", () => {
  it.each(WRITE_PATHS)(
    "%s: is accepted when a Level 5 is on the shift, refused when not",
    async (path) => {
      const w = await fillWorld();
      w.person("out");
      w.person("one", { icuCompetencyLevel: 1 });
      w.person("five", { icuCompetencyLevel: 5 });
      const alone = w.vacate(path, w.put("out", day(4)));
      const no = await w.fillBy(path, alone, "one");
      expect(no.status).toBe(422);
      expect(no.body.error).toContain("Level 5 preceptor");
      const led = w.put("out", day(6));
      w.put("five", day(6));
      expect((await w.fillBy(path, w.vacate(path, led), "one")).status).toBe(
        200,
      );
    },
  );
});

describe("an open shift nobody could take", () => {
  // The boards show shifts to come, so the clock stands before the shifts.
  const setup = async () => {
    vi.useFakeTimers({
      toFake: ["Date"],
      now: new Date("2026-03-01T15:00:00Z"),
    });
    const w = await fillWorld();
    w.person("out");
    w.person("ann");
    const id = w.openShiftRow(w.put("out", day(4)));
    const busy = w.put("ann", day(4), "ms-short");
    setOpenShift(w, id, {
      status: "no_candidates",
      reasonDetail: "Leave approved - no candidates available",
      recommendations: [],
    });
    const free = () =>
      w.db
        .delete(w.schema.assignment)
        .where(w.eq(w.schema.assignment.id, busy))
        .run();
    return { w, id, free };
  };
  const notices = (w: World) =>
    w.db.select().from(w.schema.notification).all().length;

  it("stays closed while nobody can, and the list says why", async () => {
    const { w, id } = await setup();
    try {
      const [row] = await managerList();
      expect(row.status).toBe("no_candidates");
      expect(row.nobodyReason).toBe(
        "None of your staff can take this shift. Of 1 trained for Med-Surg who could cover an RN place: 1 working at that time.",
      );
      expect(openShiftOf(w, id).status).toBe("no_candidates");
      expect(await nurseBoard("ann")).toEqual([]);
      expect(w.snapshot().audit).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(["manager", "nurse"])(
    "comes back when somebody is free again (seen first by the %s), logged once, no new messages",
    async (who) => {
      const { w, id, free } = await setup();
      try {
        free();
        const before = notices(w);
        if (who === "manager") {
          const [row] = await managerList();
          expect(row.status).toBe("pending_approval");
          expect(row.recommendations[0].staffId).toBe("ann");
          expect(row.nobodyReason).toBeUndefined();
        }
        expect((await nurseBoard("ann")).map((r) => r.id)).toEqual([id]);
        await managerList();
        const saved = openShiftOf(w, id);
        expect(saved.status).toBe("pending_approval");
        expect(saved.recommendations?.[0].staffId).toBe("ann");
        expect(w.snapshot().audit.map((a) => a.entityId)).toEqual([id]);
        expect(notices(w)).toBe(before);
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it("is left alone when its date has passed", async () => {
    const { w, id, free } = await setup();
    try {
      free();
      vi.setSystemTime(new Date("2026-03-10T15:00:00Z"));
      expect((await managerList())[0].status).toBe("no_candidates");
      expect(openShiftOf(w, id).status).toBe("no_candidates");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("raising a hand", () => {
  // The shifts are in March 2026: one that is over takes no hand (1.37.3).
  useSwapClock();
  it("a refused hand gives the real reasons and records nothing", async () => {
    const w = await fillWorld();
    w.person("out");
    w.person("ann");
    const id = w.openShiftRow(w.put("out", day(8)));
    for (const d of [2, 3, 4, 5, 6]) w.put("ann", day(d));
    w.put("ann", day(7));
    const { POST } =
      await import("@/app/api/my/open-shifts/[id]/interest/route");
    const res = await POST(
      new Request("http://localhost/x", {
        method: "POST",
        headers: { "x-staff-id": "ann" },
      }),
      { params: Promise.resolve({ id }) },
    );
    expect(res.status).toBe(422);
    const { error } = await res.json();
    expect(error).toContain("more than 60 hours in 7 days");
    expect(error).toContain("more than 5 days in a row");
    expect(error).not.toContain("competency");
    expect(w.db.select().from(w.schema.openShiftInterest).all()).toEqual([]);
  });

  it("the manager sees a volunteer's caution too", async () => {
    const w = await fillWorld();
    w.person("out", { ...ICU, icuCompetencyLevel: 4 });
    w.person("two", { ...ICU, icuCompetencyLevel: 2 });
    w.person("three", { ...ICU, icuCompetencyLevel: 3 });
    const id = w.openShiftRow(w.put("out", day(4), "icu-day"));
    w.put("two", day(4), "icu-day");
    w.db
      .insert(w.schema.openShiftInterest)
      .values({ openShiftId: id, staffId: "three" })
      .run();
    const [row] = await managerList();
    expect(row.interests[0].cautions.join(" ")).toContain("two Test (Level 2)");
  });
});
