/**
 * The hospital's own agency nurses are candidates for an open shift (1.41.10).
 * Until then the list named none, and for a charge place it said that an agency
 * nurse cannot be charge, while the generator and the Assign window put her there.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import OpenShiftsPage from "@/app/open-shifts/page";
import { shownCandidates } from "@/lib/coverage/visible-candidates";
import { NURSE, request, useSwapDatabase } from "../helpers/swap-world";
import { day, fillWorld } from "../helpers/fill-world";
import { everyRule } from "../helpers/every-rule";
import {
  act,
  mount,
  open,
  textOf,
  type Element,
} from "../helpers/page-harness";

vi.setConfig({ testTimeout: 60_000 });
useSwapDatabase();
vi.mock("@/components/ui/toast", () => ({
  useToast: () => ({ addToast: () => {} }),
}));
vi.mock("@/lib/onboarding/use-onboarding", () => ({
  useOnboarding: () => ({ practice: null }),
}));
afterEach(() => vi.unstubAllGlobals());

type World = Awaited<ReturnType<typeof fillWorld>>;
type Person = Parameters<World["person"]>[1];

const CHARGE = { isChargeNurseQualified: true, icuCompetencyLevel: 4 };
const agencyNurse = (w: World, id: string, over: Person = {}) =>
  w.person(id, {
    employmentType: "agency",
    homeUnit: null,
    fte: 0,
    hourlyRate: 100,
    ...over,
  });

const search = async (shiftId: string) => {
  const { findCandidatesForShift } =
    await import("@/lib/coverage/find-candidates");
  return findCandidatesForShift(shiftId, "out", Infinity);
};

/** `out` leaves the night of the 5th; returns the open shift and its shift. */
function vacancy(w: World, charge: boolean) {
  w.person("out", CHARGE);
  const place = w.put("out", day(5), "ms-night", { isChargeNurse: charge });
  return {
    shiftId: w.assignmentRow(place).shiftId,
    openShiftId: w.openShiftRow(place),
  };
}

/** The founder's case: three charge RNs on overtime, one charge agency RN with no hours. */
async function founderCase() {
  const w = await fillWorld();
  await everyRule(w);
  for (const id of ["ann", "bea", "cat"]) {
    w.person(id, CHARGE);
    // 36 hours in the week of the 5th, all free on the night itself.
    for (const d of [2, 3, 8]) w.put(id, day(d));
  }
  agencyNurse(w, "agy", CHARGE);
  return { w, ...vacancy(w, true) };
}

describe("agency nurses on the staff list are candidates", () => {
  it("a charge place: after three charge RNs on overtime comes the charge agency RN", async () => {
    const { shiftId } = await founderCase();
    const { candidates, nobodyReason } = await search(shiftId);
    expect(candidates.map((c) => [c.source, c.isOvertime])).toEqual([
      ["overtime", true],
      ["overtime", true],
      ["overtime", true],
      ["agency", false],
    ]);
    expect(candidates[3]).toMatchObject({
      staffId: "agy",
      staffName: "agy Test",
      isChargeNurseQualified: true,
      icuCompetencyLevel: 4,
      hoursThisWeek: 0,
      estimatedCost: 1200,
    });
    expect(nobodyReason).toBeUndefined();
  });

  it.each([
    [true, []],
    // The line for an outside agency comes last.
    [false, ["agy", "agency"]],
  ])(
    "not charge-qualified, the place held the charge duty (%s): %j",
    async (charge, listed) => {
      const w = await fillWorld();
      agencyNurse(w, "agy", { icuCompetencyLevel: 4 });
      const { candidates } = await search(vacancy(w, charge).shiftId);
      expect(candidates.map((c) => c.staffId)).toEqual(listed);
    },
  );

  it("a hard rule keeps her out: on a shift that day, or short of rest", async () => {
    const w = await fillWorld();
    for (const id of ["busy", "tired", "free"]) agencyNurse(w, id);
    w.put("busy", day(5), "ms-night", { scheduleId: "icu" });
    w.put("tired", day(5)); // off at 19:00, when the night starts
    const { candidates } = await search(vacancy(w, false).shiftId);
    expect(candidates.map((c) => c.staffId)).toEqual(["free", "agency"]);
  });

  it("the outside agency stays last, also after a named nurse on overtime", async () => {
    const w = await fillWorld();
    agencyNurse(w, "agy");
    for (const d of [2, 3, 8]) w.put("agy", day(d));
    const { candidates } = await search(vacancy(w, false).shiftId);
    expect(candidates.map((c) => [c.staffId, c.isOvertime])).toEqual([
      ["agy", true],
      ["agency", false],
    ]);
  });

  it("she is not one of the hospital's own staff: the reason nobody can stays, and nothing is reopened for her", async () => {
    const w = await fillWorld();
    agencyNurse(w, "agy", CHARGE);
    const { shiftId, openShiftId } = vacancy(w, true);
    const found = await search(shiftId);
    expect(found.candidates.map((c) => c.staffId)).toEqual(["agy"]);
    expect(found.nobodyReason).toContain("None of your staff can take");
    const { reopenIfCoverable } =
      await import("@/lib/coverage/reopen-open-shift");
    expect(
      reopenIfCoverable(
        { id: openShiftId, status: "no_candidates" },
        "2999-01-01",
        found,
      ),
    ).toBe(false);
  });

  it("leave approved and only an agency nurse can take the shift: No Candidates of the own staff, and she gets no message", async () => {
    vi.useFakeTimers({
      toFake: ["Date"],
      now: new Date(`${day(3)}T18:00:00Z`),
    });
    try {
      const w = await fillWorld();
      w.person("out", CHARGE);
      agencyNurse(w, "agy", CHARGE);
      w.put("out", day(20), "ms-day", { isChargeNurse: true });
      const { approveLeave } = await import("@/lib/leave/approve-leave");
      await approveLeave({
        staffId: "out",
        startDate: day(20),
        endDate: day(20),
        performedBy: "nurse_manager",
        previousStatus: null,
        save: () =>
          w.db
            .insert(w.schema.staffLeave)
            .values({
              staffId: "out",
              leaveType: "vacation",
              startDate: day(20),
              endDate: day(20),
              status: "approved",
            })
            .returning()
            .get(),
      });
      const { openShifts, notifications } = w.everything();
      expect(openShifts).toHaveLength(1);
      expect(openShifts[0].status).toBe("no_candidates");
      expect(openShifts[0].recommendations!.map((r) => r.staffId)).toEqual([
        "agy",
      ]);
      expect(notifications.map((n) => n.staffId)).toEqual(["out"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("the nurses' board still offers her nothing: agency staff are booked by the manager", async () => {
    vi.useFakeTimers({
      toFake: ["Date"],
      now: new Date(`${day(3)}T18:00:00Z`),
    });
    try {
      const w = await fillWorld();
      agencyNurse(w, "agy");
      w.person("ann");
      const { openShiftId } = vacancy(w, false);
      const board = await import("@/app/api/my/open-shifts/route");
      const seenBy = async (id: string) =>
        (
          await (
            await board.GET(
              request("GET", "/api/my/open-shifts", undefined, NURSE(id)),
            )
          ).json()
        ).map((r: { id: string }) => r.id);
      expect(await seenBy("ann")).toEqual([openShiftId]);
      expect(await seenBy("agy")).toEqual([]);
      const hand = await import("@/app/api/my/open-shifts/[id]/interest/route");
      const res = await hand.POST(request("POST", "/x", {}, NURSE("agy")), {
        params: Promise.resolve({ id: openShiftId }),
      });
      expect(res.status).toBe(422);
      expect((await res.json()).error).toContain(
        "Agency staff are booked by the manager",
      );
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("approving a named agency nurse", () => {
  it("puts her on the shift once, fills the request, and writes the audit line and her message", async () => {
    const { w, shiftId, openShiftId } = await founderCase();
    // No `source` in the request: the staff list says she is agency.
    const res = await w.putOpenShift(openShiftId, {
      action: "approve",
      selectedStaffId: "agy",
    });
    expect(res.status).toBe(200);
    const after = w.everything();
    const rows = after.assignments.filter((a) => a.staffId === "agy");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      shiftId,
      status: "assigned",
      isChargeNurse: true,
      isOvertime: false,
    });
    expect(after.openShifts[0]).toMatchObject({
      status: "filled",
      filledByStaffId: "agy",
      filledByAssignmentId: rows[0].id,
      selectedStaffId: "agy",
      selectedSource: "agency",
    });
    expect(w.auditOf(openShiftId)).toMatchObject([
      {
        action: "open_shift_filled",
        description:
          "Coverage approved: agy Test assigned as an agency nurse (no overtime)",
      },
    ]);
    expect(after.notifications.map((n) => n.staffId)).toEqual(["agy"]);

    const again = await w.putOpenShift(openShiftId, {
      action: "approve",
      selectedStaffId: "agy",
    });
    expect(again.status).toBe(409);
  });

  it('the word "agency" still only records that an outside agency was asked', async () => {
    const { w, shiftId, openShiftId } = await founderCase();
    await w.putOpenShift(openShiftId, {
      action: "approve",
      selectedStaffId: "agency",
    });
    expect(w.onShift(shiftId)).toEqual([]);
    expect(w.everything().openShifts[0]).toMatchObject({
      status: "approved",
      selectedStaffId: null,
      selectedSource: "agency",
    });
  });
});

describe("which candidates the window shows", () => {
  const c = (staffId: string, source: string) => ({ staffId, source });
  const staff = ["a", "b", "c", "d"].map((id) => c(id, "overtime"));
  const temps = [c("t1", "agency"), c("t2", "agency")];
  const ids = (rows: { staffId: string }[]) => rows.map((r) => r.staffId);

  it("three staff and the best agency nurse; then everybody", () => {
    const list = [...staff, ...temps, c("agency", "agency")];
    const first = shownCandidates(list, false);
    expect(ids(first.staff)).toEqual(["a", "b", "c"]);
    expect(ids(first.agency)).toEqual(["t1"]);
    expect(first.total).toBe(6);
    const all = shownCandidates(list, true);
    expect(ids(all.staff)).toEqual(["a", "b", "c", "d"]);
    expect(ids(all.agency)).toEqual(["t1", "t2"]);
  });

  it("only the outside agency: nobody is named", () => {
    expect(shownCandidates([c("agency", "agency")], false)).toEqual({
      staff: [],
      agency: [],
      cannot: [],
      total: 0,
    });
  });
});

describe("the Open Shifts window", () => {
  /** Opens Review on the one request, as GET /api/open-shifts returns it. */
  async function review() {
    const { GET } = await import("@/app/api/open-shifts/route");
    const list = await (await GET()).json();
    const sent: unknown[] = [];
    vi.stubGlobal("window", {
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => true,
      setInterval: () => 0,
      clearInterval: () => {},
    });
    vi.stubGlobal("document", {
      addEventListener: () => {},
      removeEventListener: () => {},
    });
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (init?.method === "PUT") sent.push(JSON.parse(String(init.body)));
      return Response.json(url.endsWith("/not-listed") ? null : list);
    });
    const page = mount(OpenShiftsPage);
    await page.settle();
    const table = page.all().find((e) => e.props.onReview)!;
    act(table, "onReview", list[0]);
    await page.settle();
    const rows = () => page.all().filter((e) => e.props.candidate);
    const names = () =>
      rows().map((e) => (e.props.candidate as { staffName: string }).staffName);
    const button = (label: RegExp) =>
      page
        .all()
        .filter((e: ReactElement) => (e as Element).props.onClick)
        .find((e) => label.test(textOf(e)));
    return { page, rows, names, button, sent };
  }

  it("the founder's case: her row stands under the three, above Contact Agency, and Approve sends her", async () => {
    const { w } = await founderCase();
    agencyNurse(w, "zoe", { ...CHARGE, reliabilityRating: 1 });
    const { page, rows, names, button, sent } = await review();
    expect(names()).toHaveLength(4);
    expect(names()[3]).toBe("agy Test");
    const row = open(rows()[3]);
    for (const text of ["RN", "Lv 4/5", "Charge RN", "0h this week", "$1,200"])
      expect(row.text()).toContain(text);
    const text = page.text();
    expect(text).toContain("Agency nurses on your staff list");
    expect(text.indexOf("Agency nurses on")).toBeLessThan(
      text.indexOf("Contact Agency"),
    );

    const showAll = button(/^Show all/)!;
    expect(textOf(showAll)).toBe("Show all (5)");
    act(showAll, "onClick");
    await page.settle();
    expect(names().slice(3)).toEqual(["agy Test", "zoe Test"]);
    expect(button(/^Show all/)).toBeUndefined();

    act(
      open(rows()[3])
        .all()
        .find((e) => textOf(e) === "Approve" && e.props.onClick)!,
      "onClick",
    );
    await page.settle();
    expect(sent).toEqual([
      { action: "approve", selectedStaffId: "agy", source: "agency" },
    ]);
  });

  it("no agency nurse fits: only the Contact Agency line, as before", async () => {
    const w = await fillWorld();
    w.person("ann");
    vacancy(w, false);
    const { page, names, button } = await review();
    expect(names()).toEqual(["ann Test"]);
    expect(page.text()).not.toContain("Agency nurses on your staff list");
    expect(page.text()).toContain("Ask an agency for a nurse.");
    expect(button(/^Contact Agency$/)).toBeDefined();
    expect(button(/^Show all/)).toBeUndefined();
  });
});
