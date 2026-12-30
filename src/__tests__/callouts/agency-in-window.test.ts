/**
 * The Replacement Candidates window of the Callouts page (1.41.10): who can take
 * the shift comes before who cannot, and the best agency nurse on the staff list
 * is always there. The real list and the real page, on a scratch database.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import CalloutsPage from "@/app/callouts/page";
import { CalloutTable } from "@/components/callouts/callout-table";
import { shownCandidates } from "@/lib/coverage/visible-candidates";
import { request, useSwapDatabase } from "../helpers/swap-world";
import { day, fillWorld } from "../helpers/fill-world";
import { everyRule } from "../helpers/every-rule";
import {
  act,
  type Element,
  mount,
  open,
  textOf,
} from "../helpers/page-harness";

vi.setConfig({ testTimeout: 60_000 });
useSwapDatabase();
vi.mock("@/components/ui/toast", () => ({
  useToast: () => ({ addToast: () => {} }),
}));
vi.mock("@/lib/onboarding/use-onboarding", () => ({
  useOnboarding: () => ({ practice: null }),
}));
vi.mock("@/lib/use-auto-refresh", () => ({ useAutoRefresh: () => {} }));
afterEach(() => vi.unstubAllGlobals());

type World = Awaited<ReturnType<typeof fillWorld>>;
const CHARGE = { isChargeNurseQualified: true, icuCompetencyLevel: 4 };
const AGENCY = {
  employmentType: "agency" as const,
  homeUnit: null,
  fte: 0,
  hourlyRate: 100,
};
const HEADING = "Agency nurses on your staff list";
const ROTATING = /rotating the ask/;

/** The nurse `out` calls out of the night of the 5th. */
async function hospital(charge = true) {
  const w = await fillWorld();
  await everyRule(w);
  w.person("out", CHARGE);
  const place = w.put("out", day(5), "ms-night", { isChargeNurse: charge });
  const shiftId = w.assignmentRow(place).shiftId;
  return { w, shiftId, calloutId: w.calloutRow(place) };
}
/** They offered no date, so none of them can take it. */
const perDiems = (w: World) => {
  for (const id of ["pia", "pam", "peg"])
    w.person(id, { ...CHARGE, employmentType: "per_diem" });
};
const overtimeStaff = (w: World, ids: string[]) => {
  for (const id of ids) {
    w.person(id, CHARGE);
    for (const d of [2, 3, 8]) w.put(id, day(d));
  }
};
/** `staffId` covered a callout of the 20th or later, today. */
const coveredLately = (w: World, staffId: string, date = day(20)) =>
  w.db
    .update(w.schema.callout)
    .set({
      status: "filled",
      replacementStaffId: staffId,
      resolvedAt: new Date().toISOString(),
    })
    .where(w.eq(w.schema.callout.id, w.calloutRow(w.put("out", date))))
    .run();

/** Presses Find Replacement and reads the window from top to bottom. */
async function find(calloutId: string) {
  const route = await import("@/app/api/callouts/[id]/route");
  const sent: unknown[] = [];
  vi.stubGlobal("window", { dispatchEvent: () => true });
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (init?.method === "PUT") {
      sent.push(JSON.parse(String(init.body)));
      return Response.json({});
    }
    if (url === "/api/callouts")
      return Response.json([{ id: calloutId, status: "open", counted: true }]);
    if (url !== `/api/callouts/${calloutId}`) return Response.json([]);
    return route.GET(request("GET", url), {
      params: Promise.resolve({ id: calloutId }),
    });
  });
  const page = mount(CalloutsPage);
  await page.settle();
  act(page.get(CalloutTable), "onFind", { id: calloutId });
  await page.settle();
  const isRow = (e: Element) => Boolean(e.props.candidate);
  /** The nurses and the headings between them, in the order they stand. */
  const lines = () =>
    page
      .all()
      .filter((e) => isRow(e) || e.type === "h5" || e.type === "p")
      .map((e) =>
        isRow(e)
          ? (e.props.candidate as { firstName: string }).firstName
          : textOf(e),
      )
      .filter(
        (t) => /^[a-z]+$/.test(t) || t === HEADING || /eligible/i.test(t),
      );
  const row = (name: string) =>
    open(
      page
        .all()
        .filter(isRow)
        .find(
          (e) =>
            (e.props.candidate as { firstName: string }).firstName === name,
        )!,
    );
  const showAll = () =>
    page.all().find((e) => e.props.onClick && /^Show all/.test(textOf(e)));
  return { page, lines, row, showAll, sent };
}

describe("the Replacement Candidates window", () => {
  it("the walked case: staff on overtime, the agency charge RN, then who cannot", async () => {
    const { w, calloutId } = await hospital();
    perDiems(w);
    overtimeStaff(w, ["ann", "bea", "cat", "dot"]);
    w.person("agy", { ...AGENCY, ...CHARGE });
    w.person("zed", { ...AGENCY, icuCompetencyLevel: 4 }); // cannot be charge
    coveredLately(w, "agy");
    const { page, lines, row, showAll, sent } = await find(calloutId);

    expect(lines()).toEqual([
      ...["ann", "bea", "cat"],
      HEADING,
      "agy",
      "Not eligible",
      ...["pia", "pam", "peg"],
    ]);
    const agy = row("agy").text();
    for (const s of [
      ...["RN", "Agency", "Charge RN", "Lv 4/5", "$1,200", "Assign"],
      "No other shifts this week",
    ])
      expect(agy).toContain(s);
    expect(agy).not.toMatch(ROTATING);

    // Four who would go into overtime, three per diem, two agency nurses.
    expect(textOf(showAll()!)).toBe("Show all (9)");
    act(showAll()!, "onClick");
    await page.settle();
    expect(lines()).toEqual([
      ...["ann", "bea", "cat", "dot"],
      HEADING,
      "agy",
      "Not eligible",
      ...["pia", "pam", "peg", "zed"],
    ]);
    expect(showAll()).toBeUndefined();

    const assign = row("agy")
      .all()
      .find((e) => e.props.onClick && textOf(e) === "Assign")!;
    expect(assign.props.disabled).toBe(false);
    act(assign, "onClick");
    await page.settle();
    expect(sent).toMatchObject([
      { replacementStaffId: "agy", replacementSource: "agency" },
    ]);
  });

  it("only the agency nurse can take it: she stands above the nurses who cannot", async () => {
    const { w, calloutId } = await hospital();
    perDiems(w);
    w.person("agy", { ...AGENCY, ...CHARGE });
    const { lines, row } = await find(calloutId);
    expect(lines()).toEqual([
      HEADING,
      "agy",
      "Not eligible",
      ...["pia", "pam", "peg"],
    ]);
    expect(row("agy").text()).toContain("Best match");
  });

  it("an agency nurse who cannot be charge is not offered for a charge place", async () => {
    const { w, calloutId } = await hospital();
    overtimeStaff(w, ["ann"]);
    w.person("agy", { ...AGENCY, icuCompetencyLevel: 4 });
    const { lines } = await find(calloutId);
    expect(lines()).toEqual(["ann", "Not eligible", "agy"]);
  });

  it("a Busy nurse stands under everybody who can be assigned", async () => {
    const { w, calloutId } = await hospital(false);
    w.person("bob");
    w.put("bob", day(5)); // off at 19:00, when the night starts
    w.person("agy", AGENCY);
    const { lines, row } = await find(calloutId);
    expect(lines()).toEqual([HEADING, "agy", "bob"]);
    expect(row("bob").text()).toContain("Busy that day");
  });
});

it("the order among the nurses who can take it is as it was", async () => {
  const { w, shiftId } = await hospital(false);
  w.person("agy", AGENCY);
  overtimeStaff(w, ["ann"]);
  w.person("reg");
  w.person("pia", { employmentType: "per_diem" });
  w.offers("pia", [day(5)]);
  w.person("flo", {
    employmentType: "float",
    homeUnit: null,
    crossTrainedUnits: ["Med-Surg"],
  });
  const { getEscalationOptions } = await import("@/lib/callout/escalation");
  const can = getEscalationOptions(shiftId, "out", { all: true }).filter(
    (c) => c.isEligible,
  );
  const ids = (rows: { staffId: string }[]) => rows.map((c) => c.staffId);
  // Float, then per diem and a regular nurse at the same score, overtime, agency.
  expect(ids(can)[0]).toBe("flo");
  expect(ids(can).slice(1, 3).sort()).toEqual(["pia", "reg"]);
  expect(ids(can).slice(3)).toEqual(["ann", "agy"]);
  const shown = shownCandidates(can, true);
  expect(ids([...shown.staff, ...shown.agency])).toEqual(ids(can));
  expect(shown.cannot).toEqual([]);
});

it('"rotating the ask" is said of own staff, never of an agency nurse, in both lists', async () => {
  const { w, shiftId } = await hospital(false);
  w.person("ann");
  w.person("agy", AGENCY);
  coveredLately(w, "ann");
  coveredLately(w, "agy", day(21));
  const { getEscalationOptions } = await import("@/lib/callout/escalation");
  const { findCandidatesForShift } =
    await import("@/lib/coverage/find-candidates");
  for (const list of [
    getEscalationOptions(shiftId, "out", { all: true }),
    (await findCandidatesForShift(shiftId, "out", Infinity)).candidates,
  ]) {
    const said = (id: string) =>
      list.find((c) => c.staffId === id)!.cautions.join(" ");
    expect(said("ann")).toMatch(ROTATING);
    expect(said("agy")).not.toMatch(ROTATING);
    expect(said("agy")).toContain("last resort");
  }
});
