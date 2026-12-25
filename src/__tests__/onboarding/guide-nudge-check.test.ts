/**
 * The next-step line on the schedule list and on Schedule Variants asks the
 * same check as the Publish button before it speaks of publishing (1.40.2).
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GuideNudge } from "@/components/ui/guide-nudge";
import { mount } from "../helpers/page-harness";

const at = vi.hoisted(() => ({ path: "", stage: "S4" }));
vi.mock("next/navigation", () => ({
  usePathname: () => at.path,
  useRouter: () => ({ push: () => {} }),
}));
vi.mock("@/lib/onboarding/use-onboarding", () => ({
  useOnboarding: () => ({
    practice: null,
    visits: undefined,
    guide: { stage: at.stage, activeScheduleId: "ms", dismissed: false },
  }),
}));

let asked: string[];
let broken: Record<string, string[]>;
beforeEach(() => {
  asked = [];
  broken = {};
  at.stage = "S4";
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    const { scheduleId } = JSON.parse(String(init.body));
    asked.push(scheduleId);
    return broken[scheduleId]
      ? Response.json({
          hardViolations: broken[scheduleId].map((ruleId) => ({ ruleId })),
        })
      : Response.json({}, { status: 500 });
  });
});
afterEach(() => vi.unstubAllGlobals());

const draft = (id: string, name: string, hasAssignments = true) => ({
  id,
  name,
  status: "draft",
  hasAssignments,
});

it("the list: checks the filled drafts, and names the locked one", async () => {
  at.path = "/schedule";
  broken = { ms: ["unit-qualification", "min-staff"], icu: [] };
  const line = mount(GuideNudge, {
    drafts: [draft("ms", "Med-Surg Dec28"), draft("icu", "ICU Dec28")],
  });
  expect(line.text()).not.toContain("publish");
  await line.settle();
  expect(asked).toEqual(["ms", "icu"]);
  expect(line.text()).toContain(
    "Med-Surg Dec28 has 1 issue that must be fixed before you can publish it.",
  );
});

it("Schedule Variants: locked, clear, and a check that failed", async () => {
  at.path = "/scenarios";
  const said = async () => {
    const line = mount(GuideNudge, { open: draft("ms", "Med-Surg Dec28") });
    await line.settle();
    return line.text();
  };
  broken = { ms: ["unit-qualification"] };
  expect(await said()).toContain("1 issue must be fixed before");
  broken = { ms: [] };
  expect(await said()).toContain("open it to review and publish it.");
  broken = {};
  expect(await said()).toContain("open it to review it.");
});

it("asks nothing where the line does not speak of publishing", async () => {
  at.path = "/scenarios";
  at.stage = "S6";
  await mount(GuideNudge, { open: draft("ms", "x") }).settle();
  at.stage = "S4";
  await mount(GuideNudge, { open: draft("ms", "x", false) }).settle();
  await mount(GuideNudge, {
    open: { ...draft("ms", "x"), status: "published" },
  }).settle();
  expect(asked).toEqual([]);
});
