/**
 * The schedule page and the option card both print the line about weekends in a
 * row that go on into the schedule that follows (1.37.0). The pages are run on
 * the answers of the real routes; look-back-only.test.ts tests when there is a
 * line. Scratch database.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import SchedulePage from "@/app/schedule/[id]/page";
import ScenariosPage from "@/app/scenarios/page";
import { OptionDetail } from "@/components/scenarios/option-detail";
import { StaleFiguresNote } from "@/components/schedule/stale-figures-note";
import { fairnessFigures } from "@/lib/scenarios/fairness-order";
import { leaveWorld, setUpLeaveDatabase } from "../helpers/leave-world";
import { mount, open } from "../helpers/page-harness";
import { request } from "../helpers/swap-world";

vi.mock("@/components/ui/toast", () => ({
  useToast: () => ({ addToast: () => {} }),
}));
vi.mock("@/lib/onboarding/use-onboarding", () => ({
  useOnboarding: () => ({ practice: null, guide: null }),
}));
vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "ms" }),
  useRouter: () => ({ push: () => {} }),
  useSearchParams: () => new URLSearchParams("scheduleId=ms"),
}));

setUpLeaveDatabase();

const HOLIDAYS =
  "Holidays: 1 of 2 possible (Christmas); above a fair number of 0.9";

it("the schedule page and the card say it", async () => {
  const w = await leaveWorld();
  w.addSchedule("later", "draft");
  w.db
    .update(w.schema.schedule)
    .set({ name: "April", startDate: "2026-03-30", endDate: "2026-04-26" })
    .where(w.eq(w.schema.schedule.id, "later"))
    .run();
  w.person("becky");
  w.work("becky", "2026-03-21");
  w.work("becky", "2026-03-28");
  w.work("becky", "2026-04-04", "later");
  w.person("pat", { employmentType: "per_diem" });
  for (const d of ["2026-03-07", "2026-03-14", "2026-03-21"]) w.work("pat", d);
  w.db
    .insert(w.schema.scenario)
    .values({
      scheduleId: "ms",
      name: "Fairness Optimized",
      status: "selected",
      fairnessFigures: {
        ...fairnessFigures([], new Map()),
        weekendRuns: {
          max: 2,
          longest: { count: 2, staffIds: ["becky"] },
          over: [],
        },
      },
      hardViolations: [],
      softViolations: [],
      assignmentSnapshot: w.db
        .select()
        .from(w.schema.assignment)
        .where(w.eq(w.schema.assignment.scheduleId, "ms"))
        .all(),
    })
    .run();

  w.db
    .insert(w.schema.exceptionLog)
    .values({
      entityType: "assignment",
      entityId: "becky@ms@2026-03-28",
      action: "manual_assignment",
      description: "x",
      createdAt: "2099-01-01 00:00:00",
    })
    .run();

  const schedules = await import("@/app/api/schedules/route");
  const schedule = await import("@/app/api/schedules/[id]/route");
  const scenarios = await import("@/app/api/scenarios/route");
  vi.stubGlobal("window", { dispatchEvent: () => true });
  vi.stubGlobal("document", {
    addEventListener: () => {},
    removeEventListener: () => {},
  });
  vi.stubGlobal("fetch", async (url: string) => {
    const asked = request("GET", url);
    if (url === "/api/schedules") return schedules.GET();
    if (url === "/api/schedules/ms")
      return schedule.GET(asked, { params: Promise.resolve({ id: "ms" }) });
    if (url.startsWith("/api/scenarios?")) return scenarios.GET(asked);
    if (url === "/api/evaluate")
      return Response.json({
        hardViolations: [],
        softViolations: [
          {
            ruleId: "holiday-fairness",
            ruleName: "Holiday Fairness",
            shiftId: "",
            staffId: "becky",
            description: "becky Test has worked Christmas",
            holiday: {
              worked: 1,
              possible: 2,
              above: true,
              fairNumber: 0.9,
              named: [{ name: "Christmas", days: ["2026-12-25"] }],
            },
          },
        ],
      });
    return Response.json({}, { status: 404 });
  });

  const LINE =
    'With the schedule that follows ("April"), 1 regular nurse works more than 2 weekends in a row: becky Test.';
  const page = mount(SchedulePage);
  await page.settle();
  // One statement with the line about this schedule (1.40.2).
  expect(page.text()).toContain(
    `Weekends in a row: no regular nurse over 2 inside this schedule. ${LINE}`,
  );
  // The flag panel names the holidays, not only the rule.
  expect(page.text()).toContain(HOLIDAYS);
  expect(page.text().split("Christmas (Fri, Dec 25)")).toHaveLength(2);

  const shell = mount(ScenariosPage);
  const content = shell.all().find((e) => typeof e.type === "function")!;
  const cards = open(content);
  await cards.settle();
  // The top claims this schedule only; the line itself is under "More detail".
  expect(cards.text()).toMatch(
    /Weekends: .*over \d+ in a row inside this schedule/,
  );
  const detail = renderToStaticMarkup(cards.get(OptionDetail)).replace(
    /&quot;|&#x27;/g,
    (c) => (c === "&quot;" ? '"' : "'"),
  );
  expect(detail).toMatch(
    /Weekends in a row: no regular nurse over \d+ inside this schedule\. With the schedule that follows/,
  );
  expect(detail).toContain(LINE);
  // Per-diem nurses are named beside the lines that do not count them (1.41.2),
  // on the schedule page too, once, in the same words (1.41.3).
  const PER_DIEM =
    "pat Test (per diem) works 3 weekends in a row, Mar 7 to Mar 22, and 3 of the 4 weekends in this schedule. These are days the nurse offered; the app does not limit a per-diem nurse's weekends.";
  expect(detail).toContain(PER_DIEM);
  expect(page.text().split(PER_DIEM)).toHaveLength(2);
  // The old-figures line: once, above the cards (1.38.2).
  expect(cards.all().filter((e) => e.type === StaleFiguresNote)).toHaveLength(
    1,
  );
});
