/**
 * The dashboard's status lines, state by state (1.41.7): "Your schedule is live."
 * stayed after an unpublish left only drafts. The schedules go through the real
 * choice of what a unit shows (`shownSchedule`).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DashboardPage from "@/app/dashboard/page";
import {
  shownSchedule,
  shownScheduleNote,
  type CurrentCandidate,
} from "@/lib/schedules/current";
import {
  endedNoticeText,
  endingSoonText,
  scheduleAlerts,
} from "@/lib/schedules/ended-notice";
import { liveLine, nextStepLine } from "@/lib/schedules/live-line";
import { Button } from "@/components/ui/button";
import { act, mount, textOf } from "../helpers/page-harness";

const TODAY = "2027-01-15";
let publishedCount = 0;
vi.mock("@/components/ui/toast", () => ({
  useToast: () => ({ addToast: () => {} }),
}));
vi.mock("@/lib/onboarding/use-onboarding", () => ({
  useOnboarding: () => ({
    guide: { stage: "S6", showLearn: true, dismissed: false },
    counts: { staffCount: 10, publishedCount },
    flags: {},
    practice: null,
    visits: {},
    dismiss: () => {},
  }),
}));

type Row = CurrentCandidate & { filled: number };
const row = (
  id: string,
  unit: string,
  status: Row["status"],
  [startDate, endDate]: [string, string],
  filled = 10,
): Row => ({
  id,
  name: id,
  unit,
  status,
  startDate,
  endDate,
  filled,
  hasWork: filled > 0,
  publishedAt: status === "published" ? "2027-01-01T00:00:00Z" : null,
  createdAt: "2027-01-01 00:00:00",
});
const NOW: [string, string] = ["2027-01-04", "2027-01-31"];
const LATER: [string, string] = ["2027-02-01", "2027-02-28"];
const OVER: [string, string] = ["2026-12-07", "2027-01-03"];

const show = (unit: string | null, rows: Row[]) => {
  const shown = shownSchedule(unit, rows, TODAY);
  const s = shown && {
    name: shown.schedule.name,
    status: shown.schedule.status,
    startDate: shown.schedule.startDate,
    endDate: shown.schedule.endDate,
    state: shown.state,
    id: shown.schedule.id,
  };
  return { unit, schedule: s, staffed: (shown?.schedule.filled ?? 0) > 0 };
};

describe("one unit", () => {
  it.each<[string, Row[], string, string | null]>([
    [
      "nothing imported, or staff only",
      [],
      "Your schedule is not live: there is no schedule yet.",
      "Next: create a schedule.",
    ],
    [
      "an empty schedule",
      [row("Jan", "MS", "draft", NOW, 0)],
      'Your schedule is not live: "Jan" is a draft, not published.',
      'Next: generate and publish "Jan".',
    ],
    [
      // Unpublishing makes it a draft again and clears when it was posted.
      "a draft, never published or unpublished",
      [row("Jan", "MS", "draft", NOW)],
      'Your schedule is not live: "Jan" is a draft, not published.',
      'Next: review and publish "Jan".',
    ],
    [
      "published and current",
      [row("Jan", "MS", "published", NOW)],
      "Your schedule is live.",
      null,
    ],
    [
      "published, not covering today, a draft next",
      [row("Dec", "MS", "published", OVER), row("Feb", "MS", "draft", LATER)],
      'Your schedule is not live: "Feb" is a draft, not published, and starts Mon, Feb 1.',
      'Next: review and publish "Feb".',
    ],
    [
      "published and still to start",
      [row("Feb", "MS", "published", LATER)],
      'Your schedule is not live: "Feb" is published and starts Mon, Feb 1.',
      null,
    ],
    [
      "published, every date passed",
      [row("Dec", "MS", "published", OVER)],
      'Your schedule is not live: "Dec" ended Sun, Jan 3.',
      "Next: create the next schedule.",
    ],
  ])("%s", (_, rows, live, next) => {
    expect(liveLine([show(null, rows)])).toBe(live);
    expect(nextStepLine([show(null, rows)])).toBe(next);
  });
});

describe("two units, one published and the other a draft", () => {
  const rows = [
    row("MS Jan", "Med-Surg", "published", NOW),
    row("ICU Jan", "ICU", "draft", NOW),
  ];
  const [ms, icu] = [show("Med-Surg", rows), show("ICU", rows)];
  it("All units, and each unit", () => {
    expect(liveLine([ms, icu])).toBe(
      'Med-Surg is live. ICU is not live: "ICU Jan" is a draft, not published.',
    );
    expect(nextStepLine([ms, icu])).toBe('Next: review and publish "ICU Jan".');
    expect(liveLine([ms])).toBe("Med-Surg is live.");
    expect(nextStepLine([ms])).toBeNull();
    expect(liveLine([icu])).toBe(
      'ICU is not live: "ICU Jan" is a draft, not published.',
    );
    expect(liveLine([ms, { ...ms, unit: "ICU" }])).toBe(
      "Med-Surg and ICU are live.",
    );
  });
});

it("a draft that ends soon is not called the current schedule", () => {
  const ending = (status: Row["status"]) => {
    const rows = [row("Jan", "ICU", status, ["2027-01-01", "2027-01-18"])];
    const shown = shownSchedule("ICU", rows, TODAY);
    return endingSoonText(
      scheduleAlerts("ICU", shown, rows, TODAY).scheduleEndingSoon!,
    );
  };
  expect(ending("published")).toBe(
    "ICU: current schedule ends in 3 days — create the next period",
  );
  expect(ending("draft")).toBe(
    "ICU: draft for today ends in 3 days — publish it, and create the next period",
  );
});

describe("the page", () => {
  beforeEach(() => {
    publishedCount = 0;
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
    vi.stubGlobal("window", {
      addEventListener: () => {},
      removeEventListener: () => {},
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  async function page(rows: Row[], extra: object = {}) {
    const { schedule, staffed } = show(null, rows);
    const shown = shownSchedule(null, rows, TODAY);
    const alerts = scheduleAlerts(null, shown, rows, TODAY);
    publishedCount = rows.filter((r) => r.status === "published").length;
    vi.stubGlobal("fetch", async () =>
      Response.json({
        staffCount: 10,
        totalFTE: 10,
        scheduleInfo: schedule,
        scheduleNote: shownScheduleNote(null, shown),
        ...alerts,
        totalShifts: rows.length * 10,
        filledSlots: staffed ? 10 : 0,
        totalSlots: 10,
        overstaffedShifts: 0,
        shiftsNeedAttention: 0,
        openCallouts: 0,
        laborCost: null,
        attention: [],
        attentionTotal: 0,
        prnMissingCount: 0,
        recentAudit: [],
        ...extra,
      }),
    );
    const mounted = mount(DashboardPage);
    await mounted.settle();
    const start = mounted.get(
      Button,
      (e) => textOf(e) === "Start practice mode",
    );
    return {
      mounted,
      text: mounted.text(),
      startOff: start.props.disabled,
      alerts,
    };
  }

  it("only a draft is left after an unpublish: not live, not all clear, no practice", async () => {
    const { text, startOff } = await page([row("Jan", "MS", "draft", NOW)]);
    expect(text).toContain('"Jan" is a draft, not published.');
    expect(text).toContain('Next: review and publish "Jan".');
    expect(text).toContain("Publish a schedule first; then learn them");
    expect(text).not.toContain("is live");
    expect(text).not.toContain("All Clear");
    expect(startOff).toBe(true);
  });

  it("published and current", async () => {
    const { text, startOff } = await page([row("Jan", "MS", "published", NOW)]);
    expect(text).toContain("Your schedule is live.");
    expect(text).toContain("All Clear");
    expect(startOff).toBe(false);
  });

  it("every date passed: the notice says so, and nothing is live", async () => {
    const { text, alerts } = await page([row("Dec", "MS", "published", OVER)]);
    expect(text).toContain(endedNoticeText(alerts.scheduleEnded!));
    expect(text).not.toContain("is live");
    expect(text).not.toContain("All Clear");
  });

  it("one unit chosen: the empty To do line names it, since the list has the other units' items too (1.41.8)", async () => {
    const icu = { unitNames: ["ICU", "Med-Surg"], selectedUnit: "ICU" };
    const draft = await page([row("Jan", "MS", "draft", NOW)], icu);
    expect(draft.text).toContain("Nothing on your To do list for ICU");
    const live = [row("Jan", "MS", "published", NOW)];
    expect((await page(live, icu)).text).toContain(
      "Nothing on your To do list for ICU.",
    );
    expect((await page(live)).text).toContain("Nothing on your To do list.");
  });

  it("the ? menu shows the Getting Started steps again after the first publish, until dismissed (1.41.8)", async () => {
    const live = [row("Jan", "MS", "published", NOW)];
    const kept = new Map<string, string>();
    const storage = {
      getItem: (k: string) => kept.get(k) ?? null,
      setItem: (k: string, v: string) => void kept.set(k, v),
      removeItem: (k: string) => void kept.delete(k),
    };
    vi.stubGlobal("sessionStorage", storage);
    vi.stubGlobal("localStorage", storage);
    const listeners = new Map<string, () => void>();
    vi.stubGlobal("window", {
      addEventListener: (name: string, f: () => void) => listeners.set(name, f),
      removeEventListener: () => {},
      dispatchEvent: (e: Event) => listeners.get(e.type)?.(),
    });
    vi.stubGlobal("StorageEvent", Event);
    const { reopenSteps } = await import("@/lib/onboarding/reopen-steps");
    const { mounted, text } = await page(live);
    expect(text).not.toContain("Getting Started");
    // On the Dashboard.
    reopenSteps();
    await mounted.settle();
    expect(mounted.text()).toContain("Getting Started");
    act(
      mounted
        .all()
        .filter((e) => e.type === Button && textOf(e) === "Dismiss")[0],
      "onClick",
    );
    await mounted.settle();
    expect(mounted.text()).not.toContain("Getting Started");
    // From another page: the Dashboard opens afterwards.
    reopenSteps();
    expect((await page(live)).text).toContain("Getting Started");
  });
});
