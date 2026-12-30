/**
 * One press of "Generate Schedule" on the schedule page (1.38.0). It opens the
 * variants page at once, which starts the run, once, and shows its progress
 * (?start=1); opening that page in any other way, a refresh or the back button
 * must never start one. A draft with people on it asks first, because the run
 * replaces them.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import SchedulePage from "@/app/schedule/[id]/page";
import ScenariosPage from "@/app/scenarios/page";
import { ClosesRequests } from "@/components/schedule/closes-requests";
import { ReplaceDraftDialog } from "@/components/schedule/replace-draft-dialog";
import { Button } from "@/components/ui/button";
import { takeReplaceConfirmed } from "@/lib/scenarios/replace-confirmed";
import { act, mount, open, textOf } from "../helpers/page-harness";

const go = vi.hoisted(() => ({ pushed: [] as string[], query: "" }));
vi.mock("@/components/ui/toast", () => ({
  useToast: () => ({ addToast: () => {} }),
}));
vi.mock("@/lib/onboarding/use-onboarding", () => ({
  useOnboarding: () => ({ practice: null, guide: null }),
}));
vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "ms" }),
  useRouter: () => ({
    push: (to: string) => go.pushed.push(to),
    replace: () => {},
  }),
  useSearchParams: () => new URLSearchParams(go.query),
}));

let posts: string[];
let status = "draft";
let generationInProgress = false;
let waitingRequests: object | undefined;
let people: object[] = [];

const person = {
  id: "a1",
  staffId: "s1",
  status: "assigned",
  isChargeNurse: false,
  isOvertime: false,
  staffFirstName: "Ann",
  staffLastName: "Lee",
  staffRole: "RN",
  staffCompetency: 4,
};

beforeEach(() => {
  posts = [];
  go.pushed = [];
  status = "draft";
  generationInProgress = false;
  waitingRequests = undefined;
  people = [];
  takeReplaceConfirmed("");
  vi.stubGlobal("window", { dispatchEvent: () => true });
  vi.stubGlobal("document", {
    addEventListener: () => {},
    removeEventListener: () => {},
  });
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url === "/api/scenarios/generate") {
      posts.push(String(init?.body));
      return Response.json({ jobId: "job-1" });
    }
    if (url === "/api/schedules/ms")
      return Response.json({
        id: "ms",
        name: "January",
        unit: "Med-Surg",
        startDate: "2027-01-04",
        endDate: "2027-01-31",
        status,
        generationInProgress,
        waitingRequests,
        totals: { needed: 1, filled: 0, short: 1, fillRate: 0 },
        shifts: [
          {
            id: "s",
            date: "2027-01-04",
            shiftType: "day",
            name: "Day",
            requiredStaffCount: 1,
            requiresChargeNurse: false,
            actualCensus: null,
            acuityLevel: null,
            assignments: people,
          },
        ],
      });
    if (url === "/api/evaluate")
      return Response.json({ hardViolations: [], softViolations: [] });
    if (url === "/api/schedules")
      return Response.json([
        { id: "ms", name: "January", status, unit: "Med-Surg" },
      ]);
    if (url.startsWith("/api/scenarios/generate/status"))
      return Response.json({
        jobId: "job-1",
        status: "completed",
        progress: 100,
        currentPhase: null,
        error: null,
        warnings: [],
      });
    if (url.startsWith("/api/scenarios?")) return Response.json([]);
    return Response.json({}, { status: 404 });
  });
});

it("opened while it is being generated, the page says so and asks for nothing (1.40.2)", async () => {
  generationInProgress = true;
  const page = mount(SchedulePage);
  await page.settle();
  expect(page.text()).toContain("This schedule is being generated.");
  expect(page.text()).toContain("Being generated now");
  expect(page.text()).not.toContain("generate the schedule first");
  expect(page.text()).not.toContain("Generate the schedule to check");
});

async function press() {
  const page = mount(SchedulePage);
  await page.settle();
  const button = page.get(Button, (e) => textOf(e) === "Generate Schedule");
  act(button, "onClick");
  await page.settle();
  return page;
}

describe("Generate Schedule on the schedule page", () => {
  it("an empty draft: one press opens the variants page, which starts the run", async () => {
    const page = await press();
    expect(posts).toEqual([]);
    expect(go.pushed).toEqual(["/scenarios?scheduleId=ms&start=1"]);
    // A second press while that page opens does nothing.
    expect(
      page.get(Button, (e) => textOf(e) === "Starting…").props.disabled,
    ).toBe(true);
    // Nobody was asked, so nothing is confirmed.
    expect(takeReplaceConfirmed("ms")).toBe(false);
  });

  it("a draft with people on it asks first, and can show the options instead", async () => {
    people = [person];
    const page = await press();
    expect(posts).toEqual([]);
    expect(go.pushed).toEqual([]);
    const dialog = page.get(ReplaceDraftDialog);
    expect(dialog.props).toMatchObject({ open: true, assignmentCount: 1 });
    expect(
      open(page.get(ReplaceDraftDialog)).get(ClosesRequests).props.lines,
    ).toBeNull();
    act(dialog, "onSeeOptions");
    expect(go.pushed).toEqual(["/scenarios?scheduleId=ms"]);
    expect(posts).toEqual([]);
    act(dialog, "onConfirm");
    await page.settle();
    expect(posts).toEqual([]);
    expect(go.pushed).toEqual([
      "/scenarios?scheduleId=ms",
      "/scenarios?scheduleId=ms&start=1",
    ]);
    // The yes goes with it, for this one start.
    expect(takeReplaceConfirmed("ms")).toBe(true);
    expect(takeReplaceConfirmed("ms")).toBe(false);
  });

  it("says so when requests waiting on the draft are closed with it (1.40.2)", async () => {
    people = [person];
    waitingRequests = {
      swaps: 0,
      callouts: [
        {
          name: "Ann Lee",
          date: "2027-02-27",
          shiftType: "night",
          onLeave: false,
          options: [],
        },
      ],
      openShifts: 1,
      raisedHands: 0,
    };
    const page = await press();
    expect(
      open(page.get(ReplaceDraftDialog)).get(ClosesRequests).props.lines,
    ).toEqual([
      "This closes 2 requests still waiting on this schedule: 1 callout and 1 open shift. No nurse gets a message about it.",
      "Callout of Ann Lee (Sat, Feb 27, night): the new schedule does not know about the callout and may put Ann Lee on that shift again. Check that shift afterwards.",
    ]);
  });

  it("an empty draft with a request waiting on it asks too, and speaks of nothing else (1.41.7)", async () => {
    waitingRequests = {
      swaps: 0,
      callouts: [
        {
          name: "Ann Lee",
          date: "2027-02-27",
          shiftType: "night",
          onLeave: false,
          options: [],
        },
      ],
      openShifts: 1,
      raisedHands: 0,
    };
    const page = await press();
    expect(posts).toEqual([]);
    const dialog = open(page.get(ReplaceDraftDialog));
    expect(dialog.get(ClosesRequests).props.lines).toHaveLength(2);
    expect(dialog.text()).not.toContain("0 assignments");
  });

  it("a published schedule is not generated: its options open", async () => {
    status = "published";
    await press();
    expect(posts).toEqual([]);
    expect(go.pushed).toEqual(["/scenarios?scheduleId=ms"]);
  });
});

describe("the variants page never starts a run without start=1", () => {
  it.each(["scheduleId=ms", "scheduleId=ms&job=job-1"])("%s", async (query) => {
    go.query = query;
    const shell = mount(ScenariosPage);
    const content = open(
      shell.all().find((e) => typeof e.type === "function")!,
    );
    await content.settle();
    expect(posts).toEqual([]);
  });
});
