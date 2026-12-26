/**
 * The variants page and the run it follows (1.38.1): the Generate button is
 * free again when the run is over, however it ended; pressing it on a draft
 * with people on it asks first, as the schedule page does.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ScenariosPage from "@/app/scenarios/page";
import { ReplaceDraftDialog } from "@/components/schedule/replace-draft-dialog";
import { ApplyExtraHoursDialog } from "@/components/schedule/apply-extra-hours-dialog";
import { ClosesRequests } from "@/components/schedule/closes-requests";
import { ChangeReasonDialog } from "@/components/schedule/change-reason-dialog";
import { Button } from "@/components/ui/button";
import { GuideNudge } from "@/components/ui/guide-nudge";
import { act, mount, open, textOf } from "../helpers/page-harness";

const go = vi.hoisted(() => ({ query: "" }));
vi.mock("@/components/ui/toast", () => ({
  useToast: () => ({ addToast: () => {} }),
}));
vi.mock("@/lib/onboarding/use-onboarding", () => ({
  useOnboarding: () => ({ practice: null, guide: null }),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {} }),
  usePathname: () => "/scenarios",
  useSearchParams: () => new URLSearchParams(go.query),
}));

type Status = "running" | "completed" | "failed" | "gone";
let job: Status;
let assignmentCount: number;
let groupAnswers: boolean;
let waitingRequests: object | undefined;
let posts: string[];
let looks: (() => void)[];
/** Which schedules have options, and another unit's old run beside this one. */
let hasOptions: string[];
let otherUnitDone: boolean;
/** The options of the schedule, and what was applied. */
let options: object[];
let applied: string[];

beforeEach(() => {
  go.query = "scheduleId=ms&job=job-1";
  job = "running";
  assignmentCount = 0;
  groupAnswers = true;
  waitingRequests = undefined;
  posts = [];
  looks = [];
  hasOptions = [];
  otherUnitDone = false;
  options = [];
  applied = [];
  vi.stubGlobal("window", { dispatchEvent: () => true });
  // The page looks every two seconds; here a look is made when the test says so.
  vi.stubGlobal("setInterval", (look: () => void) => looks.push(look));
  vi.stubGlobal("clearInterval", (id: number) => {
    looks[id - 1] = () => {};
  });
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url === "/api/scenarios/generate") {
      posts.push(String(init?.body));
      return Response.json({ jobId: "job-2" });
    }
    if (url === "/api/schedules")
      return Response.json(
        [
          { id: "ms", name: "January", status: "draft", unit: "Med-Surg" },
          { id: "icu", name: "January ICU", status: "draft", unit: "ICU" },
        ].map((s) => ({ ...s, hasOptions: hasOptions.includes(s.id) })),
      );
    const state = { progress: 50, currentPhase: null, error: null };
    if (url.startsWith("/api/scenarios/generate/status"))
      return job === "gone"
        ? Response.json({}, { status: 404 })
        : Response.json({ jobId: "j", status: job, warnings: [], ...state });
    if (url.startsWith("/api/scenarios/generate/group"))
      return groupAnswers
        ? Response.json({
            members: [
              {
                scheduleId: "ms",
                name: "January",
                unit: "Med-Surg",
                tightness: 1,
                assignmentCount,
                waitingRequests,
                skipped: null,
                note: null,
                job:
                  job === "gone"
                    ? null
                    : {
                        jobId: "j",
                        createdAt: "2026-12-25 10:00:00",
                        status: job,
                        ...state,
                      },
              },
              ...(otherUnitDone
                ? [
                    {
                      scheduleId: "icu",
                      name: "January ICU",
                      unit: "ICU",
                      tightness: 2,
                      assignmentCount: 100,
                      skipped: null,
                      note: null,
                      job: {
                        jobId: "old",
                        createdAt: "2026-12-25 09:50:00",
                        ...state,
                        status: "completed",
                      },
                    },
                  ]
                : []),
            ],
          })
        : Response.json({}, { status: 500 });
    if (url.startsWith("/api/scenarios?")) return Response.json(options);
    if (init?.method === "PUT") {
      applied.push(`${url} ${init.body}`);
      return Response.json({ complianceIssues: 0 });
    }
    return Response.json({}, { status: 404 });
  });
});
afterEach(() => vi.unstubAllGlobals());

async function arrive() {
  const shell = mount(ScenariosPage);
  const page = open(shell.all().find((e) => typeof e.type === "function")!);
  await page.settle();
  return page;
}
type Page = Awaited<ReturnType<typeof arrive>>;
const generate = (page: Page) =>
  page.get(Button, (e) => /^Generat(e Schedule|ing…)$/.test(textOf(e)));

describe("the Generate button after a run", () => {
  it.each(["completed", "failed", "gone"] as const)(
    "is free again when the run it follows is %s",
    async (end) => {
      const page = await arrive();
      expect(generate(page).props.disabled).toBe(true);
      job = end;
      for (const look of [...looks]) look();
      await page.settle();
      expect(textOf(generate(page))).toBe("Generate Schedule");
      expect(generate(page).props.disabled).toBe(false);
    },
  );

  it.each(["completed", "failed"] as const)(
    "is free on arrival when the run is already %s",
    async (end) => {
      job = end;
      expect(generate(await arrive()).props.disabled).toBe(false);
    },
  );

  it("a run under way is followed to its end without its address", async () => {
    go.query = "scheduleId=ms";
    const page = await arrive();
    expect(textOf(generate(page))).toBe("Generating…");
    job = "completed";
    for (const look of [...looks]) look();
    await page.settle();
    expect(generate(page).props.disabled).toBe(false);
  });
});

describe("Generate on the variants page", () => {
  beforeEach(() => {
    go.query = "scheduleId=ms";
    job = "completed";
  });

  it("an empty draft starts at once", async () => {
    const page = await arrive();
    act(generate(page), "onClick");
    await page.settle();
    expect(posts).toHaveLength(1);
  });

  it("a filled draft asks first; cancel and the options start nothing", async () => {
    assignmentCount = 252;
    const page = await arrive();
    act(generate(page), "onClick");
    await page.settle();
    expect(posts).toEqual([]);
    const dialog = () => page.get(ReplaceDraftDialog);
    expect(dialog().props).toMatchObject({ open: true, assignmentCount: 252 });
    act(dialog(), "onSeeOptions");
    await page.settle();
    expect(dialog().props.open).toBe(false);
    expect(posts).toEqual([]);
    act(generate(page), "onClick");
    await page.settle();
    act(dialog(), "onConfirm");
    await page.settle();
    expect(posts).toHaveLength(1);
    expect(dialog().props.open).toBe(false);
  });

  it("starts nothing when what the draft holds cannot be read", async () => {
    const page = await arrive();
    groupAnswers = false;
    act(generate(page), "onClick");
    await page.settle();
    expect(posts).toEqual([]);
    expect(page.text()).toContain("Could not check what would be replaced");
  });
});

describe("applying a Cost option that gives a nurse more hours past contract (1.41.0)", () => {
  const nobody = { count: 0, staffIds: [] };
  const cost = (extraHours?: object) => ({
    id: "cost",
    scheduleId: "ms",
    name: "Cost Optimized",
    description: "The cheapest of the schedules built.",
    status: "draft",
    offered: true,
    notOffered: false,
    legacy: false,
    notOfferedReason: null,
    changedAssignments: 4,
    fairnessAssignments: 252,
    staffWithoutRate: 0,
    costDifferenceFromFairness: -200,
    figureNames: { t: "Tiffany Ross" },
    facts: { agencyShifts: 0, floatShifts: 0, overtimeShifts: 0 },
    fairnessFigures: {
      staffOvertime: 0,
      mostOvertime: nobody,
      mostUnmetPreferences: nobody,
      unmetPreferences: 0,
      mostWeekendShifts: nobody,
      regularWeekendShifts: 0,
      ...(extraHours ? { extraHours } : {}),
    },
  });
  const applyButton = (page: Page) =>
    page.get(Button, (e) => textOf(e) === "Apply");

  beforeEach(() => {
    go.query = "scheduleId=ms";
    job = "completed";
  });

  it("names the nurse and the hours first, and asks no reason", async () => {
    options = [
      cost({
        nurses: [
          {
            staffId: "t",
            contractHours: 96,
            costHours: 144,
            fairnessHours: 96,
            elsewhereHours: 0,
          },
        ],
        perDiemInFairness: true,
      }),
    ];
    const page = await arrive();
    const dialog = () => page.get(ApplyExtraHoursDialog);
    expect(dialog().props.note).toBeNull();
    act(applyButton(page), "onClick");
    await page.settle();
    expect(applied).toEqual([]);
    expect(dialog().props.note).toMatchObject({
      lines: [
        "Tiffany Ross: 144 hours here, 96 in Fairness Optimized (contract 96)",
      ],
    });
    act(dialog(), "onCancel");
    await page.settle();
    expect(dialog().props.note).toBeNull();
    act(applyButton(page), "onClick");
    await page.settle();
    act(dialog(), "onConfirm");
    await page.settle();
    expect(applied).toEqual(['/api/scenarios/cost {"action":"apply"}']);
  });

  it("requests waiting on the schedule: any option says first that they are closed (1.41.7)", async () => {
    options = [cost()];
    waitingRequests = { swaps: 1, callouts: [], openShifts: 0, raisedHands: 0 };
    const page = await arrive();
    act(applyButton(page), "onClick");
    await page.settle();
    expect(applied).toEqual([]);
    const dialog = () => page.get(ApplyExtraHoursDialog);
    const words = open(dialog()).text();
    expect(words).toContain("Apply Cost Optimized");
    expect(open(dialog()).get(ClosesRequests).props.lines).toEqual([
      "This closes 1 request still waiting on this schedule: 1 shift swap. In the nurse app, each nurse in a swap is told that the request was closed because the schedule was changed.",
    ]);
    expect(words).not.toContain("extra hours");
    act(dialog(), "onCancel");
    await page.settle();
    expect(open(dialog()).text()).not.toContain("Cost Optimized");
    expect(applied).toEqual([]);
    act(applyButton(page), "onClick");
    await page.settle();
    act(dialog(), "onConfirm");
    await page.settle();
    expect(applied).toHaveLength(1);
  });

  it("the window that asks for a reason has the same line (1.41.7)", async () => {
    const option = cost();
    options = [
      {
        ...option,
        fairnessFigures: {
          ...option.fairnessFigures,
          contractCuts: [
            {
              staffId: "t",
              contractHours: 96,
              costHours: 72,
              fairnessHours: 84,
            },
          ],
        },
      },
    ];
    const sick = (name: string, optionId: string) => ({
      name,
      date: "2027-02-27",
      shiftType: "night",
      onLeave: false,
      options: [{ id: optionId, onShift: true, otherShifts: [] }],
    });
    waitingRequests = {
      swaps: 0,
      callouts: [sick("Laura Peterson", "cost"), sick("Bo Day", "fair")],
      openShifts: 0,
      raisedHands: 0,
    };
    const page = await arrive();
    act(applyButton(page), "onClick");
    await page.settle();
    expect(applied).toEqual([]);
    expect(page.get(ChangeReasonDialog).props.open).toBe(true);
    // Judged for the option pressed (1.41.8).
    expect(page.get(ClosesRequests).props.lines).toEqual([
      "This closes 2 requests still waiting on this schedule: 2 callouts. No nurse gets a message about it.",
      expect.stringContaining(
        "applying it puts Laura Peterson back on that shift",
      ),
      expect.stringContaining(
        "this option does not put Bo Day back on that shift",
      ),
    ]);
  });

  it("nothing is applied when what is waiting cannot be read (1.41.7)", async () => {
    options = [cost()];
    const page = await arrive();
    groupAnswers = false;
    act(applyButton(page), "onClick");
    await page.settle();
    expect(applied).toEqual([]);
    expect(page.text()).toContain("Could not check what would be replaced");
  });

  it("any other option is applied at once", async () => {
    options = [cost()];
    const page = await arrive();
    act(applyButton(page), "onClick");
    await page.settle();
    expect(applied).toHaveLength(1);
  });
});

it("the banner is told whether options are on the page", async () => {
  go.query = "";
  const page = await arrive();
  expect(page.get(GuideNudge).props.optionsShown).toBe(false);
});

describe("opened without a schedule (1.38.2)", () => {
  beforeEach(() => {
    go.query = "";
    job = "completed";
  });
  const chosen = (page: Page) => generate(page).props.disabled === false;

  it("the only schedule with options is chosen", async () => {
    hasOptions = ["ms"];
    expect(chosen(await arrive())).toBe(true);
  });

  it.each([[[]], [["ms", "icu"]]])(
    "otherwise the page asks which, and never to generate again (%j)",
    async (ids) => {
      hasOptions = ids;
      const page = await arrive();
      expect(chosen(page)).toBe(false);
      expect(page.text()).toContain(
        "Choose a schedule above to see its options.",
      );
      expect(page.text()).not.toContain("No schedule options yet");
      expect(page.text()).not.toContain("Press Generate Schedule");
    },
  );
});

it("one unit's own run never opens the list of all units, and is followed to its end (1.38.2)", async () => {
  otherUnitDone = true;
  const page = await arrive();
  const list = "All units for these dates, tightest unit first";
  expect(page.text()).not.toContain(list);
  expect(generate(page).props.disabled).toBe(true);
  job = "completed";
  for (const look of [...looks]) look();
  await page.settle();
  expect(page.text()).not.toContain(list);
  expect(generate(page).props.disabled).toBe(false);
});
