/**
 * Practice mode on the screen: opening a page ends no step, the banner's buttons do,
 * and "Remove my practice entries" says what it did.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import DashboardPage from "@/app/dashboard/page";
import { Button } from "@/components/ui/button";
import { GuideNudge } from "@/components/ui/guide-nudge";
import { OnboardingProvider } from "@/lib/onboarding/use-onboarding";
import type { PracticeStatus } from "@/lib/onboarding/guide";
import { act, mount, textOf } from "../helpers/page-harness";

const on = vi.hoisted(() => ({
  path: "",
  context: {} as Record<string, unknown>,
  toasts: [] as Record<string, unknown>[],
  pushed: [] as string[],
  kept: [] as string[] | null,
}));
vi.mock("next/navigation", () => ({
  usePathname: () => on.path,
  useRouter: () => ({ push: (to: string) => on.pushed.push(to) }),
}));
vi.mock("@/components/ui/toast", () => ({
  useToast: () => ({
    addToast: (t: Record<string, unknown>) => on.toasts.push(t),
  }),
}));

const practice: PracticeStatus = {
  active: true,
  items: {
    leaveA: { id: "a", status: "approved" },
    leaveB: { id: "b", status: "approved" },
    swap: { id: "s", status: "pending" },
    generatedCallout: { id: "c", status: "open" },
    generatedOpenShift: { id: "o", status: "pending_approval" },
  },
};
const counts = {
  staffCount: 9,
  unitsCount: 1,
  scheduleCount: 1,
  generatedCount: 1,
  publishedCount: 1,
  activeSchedule: { id: "ms", status: "published", hasAssignments: true },
};

let stored: Map<string, string>;
beforeEach(() => {
  stored = new Map([["fcg:celebrated", "true"]]);
  Object.assign(on, { path: "/callouts", toasts: [], pushed: [], kept: [] });
  const local = {
    getItem: (k: string) => stored.get(k) ?? null,
    setItem: (k: string, v: string) => void stored.set(k, v),
    removeItem: (k: string) => void stored.delete(k),
  };
  vi.stubGlobal("localStorage", local);
  const events = { addEventListener() {}, removeEventListener() {} };
  vi.stubGlobal("window", { ...events, localStorage: local });
  vi.stubGlobal("document", { ...events, visibilityState: "visible" });
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (init?.method === "DELETE")
      return on.kept
        ? Response.json({ removed: {}, kept: on.kept })
        : Response.json({}, { status: 500 });
    if (url.startsWith("/api/practice-examples"))
      return Response.json(practice);
    if (url.startsWith("/api/notifications"))
      return Response.json({ onboarding: counts });
    return Response.json({
      scheduleInfo: null,
      scheduleEndingSoon: null,
      scheduleEnded: null,
      unitCards: null,
      attention: [],
      recentAudit: [],
      toCome: { needAttention: 0 },
      totalFTE: 9,
      fillRate: 100,
    });
  });
});
afterEach(() => vi.unstubAllGlobals());

/** The provider as it runs, and a component inside it reading its value. */
async function provider() {
  const app = mount(OnboardingProvider, { children: null });
  await app.settle();
  const value = () => app.all()[0].props.value as Record<string, unknown>;
  const context = app.all()[0].type as unknown as {
    _currentValue: unknown;
  };
  const inside = async (component: Parameters<typeof mount>[0]) => {
    await app.settle();
    context._currentValue = value();
    const page = mount(component);
    await page.settle();
    return page;
  };
  return { inside };
}
const press = (page: ReturnType<typeof mount>, label: string) =>
  act(page.get(Button, label), "onClick");

it.each([
  ["/callouts", "Press Find Replacement", "The practice callout is still open"],
  ["/open-shifts", "Press Review", "The practice open shift is still open"],
])("%s: opening it is not enough, the button is", async (path, doIt, moved) => {
  on.path = path;
  const { inside } = await provider();
  const banner = await inside(GuideNudge);
  expect(banner.text()).toContain(doIt);
  press(banner, "Move on without filling it");
  expect((await inside(GuideNudge)).text()).toContain(moved);
  expect(on.pushed).toEqual([]);
});

it("census and audit: the button ends the step and opens the next page", async () => {
  on.path = "/census";
  const { inside } = await provider();
  press(await inside(GuideNudge), "Done with census — continue");
  expect(on.pushed).toEqual(["/audit"]);
  expect((await inside(GuideNudge)).text()).toContain("Done here.");
});

it.each([
  [
    "all back",
    [],
    {
      title: "Practice entries removed.",
      description: "Your schedule is back as it was.",
      variant: "success",
    },
  ],
  [
    "something kept",
    ["The swap stayed.", "The census is still Red."],
    {
      title: "Practice entries removed.",
      description: "The swap stayed. The census is still Red.",
      variant: "warning",
    },
  ],
  [
    "the server failed",
    null,
    {
      title: "Practice entries not removed.",
      description: "Something went wrong. Try again.",
      variant: "error",
    },
  ],
])("Remove my practice entries: %s", async (_, kept, toast) => {
  on.path = "/dashboard";
  on.kept = kept;
  const { inside } = await provider();
  const page = await inside(DashboardPage);
  press(page, "Remove my practice entries");
  await page.settle();
  expect(on.toasts).toEqual([expect.objectContaining(toast)]);
  // What is left to check stays on the card after the toast has gone.
  expect(textOf(page.all()[0]).includes(toast.description)).toBe(
    toast.variant !== "success",
  );
});
