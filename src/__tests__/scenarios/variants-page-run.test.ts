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
import { Select } from "@/components/ui/select";
import {
  confirmReplace,
  takeReplaceConfirmed,
} from "@/lib/scenarios/replace-confirmed";
import { act, mount, open, textOf } from "../helpers/page-harness";

const go = vi.hoisted(() => ({
  query: "",
  replaced: [] as string[],
  toasts: [] as object[],
}));
vi.mock("@/components/ui/toast", () => ({
  useToast: () => ({ addToast: (t: object) => go.toasts.push(t) }),
}));
vi.mock("@/lib/onboarding/use-onboarding", () => ({
  useOnboarding: () => ({ practice: null, guide: null }),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: () => {},
    replace: (to: string) => go.replaced.push(to),
  }),
  usePathname: () => "/scenarios",
  useSearchParams: () => new URLSearchParams(go.query),
}));

type Status = "running" | "completed" | "failed" | "gone";
let job: Status;
let assignmentCount: number;
let groupAnswers: boolean;
let waitingRequests: object | undefined;
let posts: string[];
let answer: () => Response | Promise<Response>;
let looks: (() => void)[];
/** The build the run is at and for how long it has run; whether polls are answered. */
let phase: string | null;
let runningSeconds: number | null;
let statusAnswers: boolean;
let statusAsked: number;
/** Which schedules have options, and another unit's old run beside this one. */
let hasOptions: string[];
let otherUnitDone: boolean;
/** The options of the schedule, and what was applied. */
let options: object[];
let applied: string[];
/** What the server says is under way, for a page opened without a schedule. */
let underWay: { jobId: string; scheduleId: string } | null;

beforeEach(() => {
  go.query = "scheduleId=ms&job=job-1";
  job = "running";
  assignmentCount = 0;
  groupAnswers = true;
  waitingRequests = undefined;
  posts = [];
  answer = () => Response.json({ jobId: "job-2" });
  go.replaced = [];
  go.toasts = [];
  takeReplaceConfirmed("");
  looks = [];
  phase = null;
  runningSeconds = null;
  statusAnswers = true;
  statusAsked = 0;
  hasOptions = [];
  otherUnitDone = false;
  options = [];
  applied = [];
  underWay = null;
  vi.stubGlobal("window", { dispatchEvent: () => true });
  // The page looks every two seconds; here a look is made when the test says so.
  vi.stubGlobal("setInterval", (look: () => void) => looks.push(look));
  vi.stubGlobal("clearInterval", (id: number) => {
    looks[id - 1] = () => {};
  });
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url === "/api/scenarios/generate") {
      posts.push(String(init?.body));
      return answer();
    }
    if (url === "/api/schedules")
      return Response.json(
        [
          { id: "ms", name: "January", status: "draft", unit: "Med-Surg" },
          { id: "icu", name: "January ICU", status: "draft", unit: "ICU" },
        ].map((s) => ({ ...s, hasOptions: hasOptions.includes(s.id) })),
      );
    const state = { progress: 50, currentPhase: phase, error: null };
    if (url === "/api/scenarios/generate/status?active=1")
      return Response.json({ run: underWay });
    if (url.startsWith("/api/scenarios/generate/status")) {
      statusAsked++;
      if (!statusAnswers) return new Promise(() => {});
      return job === "gone"
        ? Response.json({}, { status: 404 })
        : Response.json({
            jobId: "j",
            status: job,
            warnings: [],
            runningSeconds,
            ...state,
          });
    }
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

describe("the bar while a run goes (1.41.10)", () => {
  afterEach(() => vi.useRealTimers());

  it("a page opened during the run says which build it is at and for how long it has run, also while no answer comes", async () => {
    vi.useFakeTimers({
      toFake: ["Date"],
      now: new Date("2026-12-27T10:00:00"),
    });
    phase = "Building schedule 2 of 5";
    runningSeconds = 27;
    const page = await arrive();
    expect(page.text()).toContain("Building schedule 2 of 5");
    expect(page.text()).toContain("27 seconds so far");
    expect(page.text()).not.toContain("%");

    statusAnswers = false;
    const later = async (seconds: number) => {
      vi.setSystemTime(Date.now() + seconds * 1000);
      for (const look of [...looks]) look();
      await page.settle();
    };
    const asked = statusAsked;
    await later(3);
    expect(page.text()).toContain("30 seconds so far");
    await later(35);
    expect(page.text()).toContain("1 minute 5 seconds so far");
    // One look waits for its answer; the others are not sent on top of it.
    expect(statusAsked).toBe(asked + 1);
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

describe("opened by Generate Schedule on the schedule page (?start=1)", () => {
  beforeEach(() => {
    go.query = "scheduleId=ms&start=1";
    job = "gone";
  });
  const shell = () =>
    mount(ScenariosPage)
      .all()
      .find((e) => typeof e.type === "function")!;
  const followed = "/scenarios?scheduleId=ms&job=job-2";

  it.each([false, true])(
    "starts one run and puts its job in the address (effects run twice: %s)",
    async (strict) => {
      const page = open(shell(), { strict });
      await page.settle();
      expect(posts).toEqual([JSON.stringify({ scheduleId: "ms" })]);
      expect(go.replaced).toEqual([followed]);
      expect(go.toasts).toEqual([]);
    },
  );

  it("shows the bar before the server has answered", async () => {
    let reply = (_: Response) => {};
    answer = () => new Promise<Response>((r) => (reply = r));
    const page = open(shell());
    expect(posts).toEqual([]);
    await page.settle();
    expect(posts).toHaveLength(1);
    expect(page.text()).toContain("Starting…");
    expect(page.text()).toContain("Building schedules");
    expect(generate(page).props.disabled).toBe(true);
    expect(go.replaced).toEqual([]);
    job = "running";
    phase = "Building schedule 1 of 5";
    reply(Response.json({ jobId: "job-2" }));
    await page.settle();
    expect(page.text()).toContain("Building schedule 1 of 5");
    expect(go.replaced).toEqual([followed]);
  });

  it("a yes given on the schedule page is not asked for again, and counts once", async () => {
    assignmentCount = 252;
    confirmReplace("ms");
    await arrive();
    expect(posts).toHaveLength(1);
    expect(go.replaced).toEqual([followed]);
    const again = await arrive();
    expect(posts).toHaveLength(1);
    expect(again.get(ReplaceDraftDialog).props.open).toBe(true);
  });

  it("an address typed for a filled draft asks first", async () => {
    assignmentCount = 252;
    confirmReplace("icu");
    const page = await arrive();
    expect(posts).toEqual([]);
    expect(page.get(ReplaceDraftDialog).props.open).toBe(true);
    expect(generate(page).props.disabled).toBe(false);
    expect(go.replaced).toEqual(["/scenarios?scheduleId=ms"]);
    act(page.get(ReplaceDraftDialog), "onConfirm");
    await page.settle();
    expect(posts).toHaveLength(1);
  });

  it("refreshed while the run goes: follows it and starts nothing", async () => {
    job = "running";
    assignmentCount = 100;
    const page = await arrive();
    expect(posts).toEqual([]);
    expect(page.get(ReplaceDraftDialog).props.open).toBe(false);
    expect(generate(page).props.disabled).toBe(true);
    expect(go.replaced).toEqual(["/scenarios?scheduleId=ms&job=j"]);
  });

  it("refused because a run is under way: follows that run", async () => {
    answer = () => {
      job = "running";
      return Response.json(
        { error: "Running", jobId: "job-0" },
        { status: 409 },
      );
    };
    const page = await arrive();
    expect(go.replaced).toEqual(["/scenarios?scheduleId=ms&job=job-0"]);
    expect(go.toasts).toEqual([]);
    expect(textOf(generate(page))).toBe("Generating…");
  });

  it.each([
    ["No staff", () => Response.json({ error: "No staff" }, { status: 422 })],
    ["Please try again.", () => Promise.reject(new Error("offline"))],
  ])("could not start (%s): says so and frees the button", async (why, a) => {
    answer = a;
    const page = await arrive();
    expect(go.toasts).toEqual([
      {
        title: "Could not generate the schedule",
        description: why,
        variant: "error",
      },
    ]);
    expect(page.text()).toContain(`Generation failed: ${why}`);
    expect(generate(page).props.disabled).toBe(false);
    expect(go.replaced).toEqual(["/scenarios?scheduleId=ms"]);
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

describe("opened without a schedule while a run goes (1.41.10)", () => {
  beforeEach(() => {
    go.query = "";
    hasOptions = ["icu"];
  });

  it("the schedule being generated is chosen, before the only one with options, and its bar shows", async () => {
    underWay = { jobId: "j", scheduleId: "ms" };
    phase = "Building schedule 4 of 15";
    const page = await arrive();
    expect(page.get(Select).props.value).toBe("ms");
    expect(page.text()).toContain("Building schedule 4 of 15");
    expect(page.text()).not.toContain("No schedule chosen");
    expect(go.replaced).toEqual(["/scenarios?scheduleId=ms&job=j"]);
  });

  it("nothing under way: as before", async () => {
    job = "completed";
    const page = await arrive();
    expect(page.get(Select).props.value).toBe("icu");
    expect(page.text()).not.toContain("Building schedules");
    expect(go.replaced).toEqual([]);
  });
});

describe("the address, the cards and the end of a run (1.41.10)", () => {
  const card = (id: string, name: string, more: object = {}) => ({
    id,
    scheduleId: "ms",
    name,
    description: null,
    status: "draft",
    offered: null,
    notOffered: false,
    legacy: false,
    notOfferedReason: null,
    changedAssignments: null,
    fairnessAssignments: null,
    staffWithoutRate: 0,
    costDifferenceFromFairness: null,
    figureNames: {},
    facts: { agencyShifts: 0, floatShifts: 0, overtimeShifts: 0 },
    fairnessFigures: null,
    ...more,
  });
  const fair = card("fair", "Fairness Optimized");
  const cost = card("cost", "Cost Optimized", { offered: true });
  const notOffered = card("cost", "Cost Optimized", {
    offered: false,
    notOffered: true,
    notOfferedReason: "cost_none_cheaper",
  });
  const EARLIER =
    "These are the options from the last run. New ones are being built.";
  const buttons = (page: Page) =>
    page
      .all()
      .filter((e) => e.type === Button && /^(Apply|Reject)$/.test(textOf(e)))
      .map((e) => !!e.props.disabled);
  const end = async (page: Page, how: Status = "completed") => {
    job = how;
    for (const look of [...looks]) look();
    await page.settle();
  };

  /** The two ways a run starts. */
  const ways = [
    ["the page's own button", "scheduleId=ms"],
    ["the schedule page", "scheduleId=ms&start=1"],
  ] as const;
  const started = async (query: string) => {
    go.query = query;
    job = "completed";
    options = [fair, cost];
    answer = () => {
      job = "running";
      return Response.json({ jobId: "job-2" });
    };
    const page = await arrive();
    if (!query.includes("start=1")) {
      expect(page.text()).not.toContain(EARLIER);
      expect(buttons(page)).toEqual([false, false, false, false]);
      act(generate(page), "onClick");
      await page.settle();
    }
    return page;
  };

  it.each(ways)(
    "started from %s: job= in the address, the old cards marked and not to be applied, two options announced once",
    async (_, query) => {
      const page = await started(query);
      const address = ["/scenarios?scheduleId=ms&job=job-2"];
      expect(go.replaced).toEqual(address);
      expect(page.text()).toContain(EARLIER);
      expect(buttons(page)).toEqual([true, true, true, true]);
      expect(go.toasts).toEqual([]);

      await end(page);
      expect(go.replaced).toEqual(address);
      expect(page.text()).not.toContain(EARLIER);
      expect(buttons(page)).toEqual([false, false, false, false]);
      expect(go.toasts).toMatchObject([
        { title: "Two options are ready.", variant: "success" },
      ]);
    },
  );

  it("one option: the reason on the page is in the message", async () => {
    const page = await started("scheduleId=ms");
    options = [fair, notOffered];
    await end(page);
    expect(go.toasts).toHaveLength(1);
    const { title, description } = go.toasts[0] as Record<string, string>;
    expect(title).toBe("One option is ready.");
    expect(description).toMatch(/^Cost check: /);
    expect(page.text()).toContain(description);
  });

  it("a failed run announces nothing, and the cards are normal again", async () => {
    const page = await started("scheduleId=ms");
    await end(page, "failed");
    expect(go.toasts).toEqual([]);
    expect(page.text()).toContain("Generation failed");
    expect(page.text()).not.toContain(EARLIER);
  });

  it("an address whose run was over before announces nothing", async () => {
    job = "completed";
    options = [fair, cost];
    const page = await arrive();
    expect(go.toasts).toEqual([]);
    expect(go.replaced).toEqual([]);
    expect(buttons(page)).toEqual([false, false, false, false]);
  });

  it("another schedule chosen during the run: its cards are its own", async () => {
    const page = await started("scheduleId=ms");
    act(page.get(Select), "onValueChange", "icu");
    await page.settle();
    expect(page.text()).toContain("Building schedules");
    expect(page.text()).not.toContain(EARLIER);
  });

  it("two units with drafts for these dates: still announced once, also after a look without an answer", async () => {
    go.query = "scheduleId=ms";
    otherUnitDone = true;
    options = [fair, cost];
    const page = await arrive();
    expect(page.text()).toContain(EARLIER);
    groupAnswers = false;
    for (const look of [...looks]) look();
    await page.settle();
    groupAnswers = true;
    await end(page);
    expect(go.toasts).toHaveLength(1);
    expect(page.text()).not.toContain(EARLIER);
    expect(generate(page).props.disabled).toBe(false);
  });
});
