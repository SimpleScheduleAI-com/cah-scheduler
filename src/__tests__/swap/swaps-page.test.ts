/**
 * The swaps page itself: that Deny asks first and sends nothing until it is
 * confirmed, that the Log Swap Request window says what happens next, and that
 * its lists say which shifts are in a draft (1.37.0). The words are tested in
 * window-words.test.ts; here, that the page uses them.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { StaffPicker } from "@/components/staff/staff-picker";
import { SwapTable } from "@/components/swaps/swap-table";
import {
  DenySwapDialog,
  DenySwapForm,
} from "@/components/swaps/deny-swap-dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { RowActions } from "@/components/ui/row-actions";
import { Select, SelectItem } from "@/components/ui/select";
import SwapsPage from "@/app/swaps/page";
import { act, mount, open, textOf } from "../helpers/page-harness";

vi.mock("@/components/ui/toast", () => ({
  useToast: () => ({ addToast: () => {} }),
}));
vi.mock("@/lib/onboarding/use-onboarding", () => ({
  useOnboarding: () => ({ practice: null }),
}));
vi.mock("@/lib/use-auto-refresh", () => ({ useAutoRefresh: () => {} }));

const person = (id: string, firstName: string) => ({
  id,
  firstName,
  lastName: "Test",
  role: "RN",
  isActive: true,
});
const swap = {
  id: "s1",
  requestingStaffId: "ann",
  targetStaffId: "bea",
  requestingAssignmentId: "a1",
  targetAssignmentId: "b1",
  status: "pending",
  notes: null,
  counted: true,
  noSignIn: ["bea"],
  requestedAt: "2027-01-01T12:00:00Z",
  requestor: person("ann", "Ann"),
  target: person("bea", "Bea"),
};
const shift = (id: string, date: string, scheduleStatus: string) => ({
  id,
  date,
  shiftName: "Day Shift",
  startTime: "07:00",
  endTime: "19:00",
  scheduleName: "January",
  scheduleStatus,
  isChargeNurse: false,
});
const ANSWERS: Record<string, unknown> = {
  "/api/swap-requests": [swap],
  "/api/staff": [swap.requestor, swap.target],
  "/api/assignments?staffId=ann": [shift("a1", "2027-01-08", "draft")],
  "/api/assignments?staffId=bea": [
    shift("b1", "2027-01-09", "published"),
    shift("b2", "2027-01-10", "draft"),
  ],
  "/api/swap-colleagues?assignmentId=a1": {
    colleagues: [{ staffId: "bea", assignmentIds: ["b1", "b2"] }],
    nobody: null,
    canSignIn: ["ann"],
  },
};
let sent: { method: string; url: string; body: unknown }[];

beforeEach(() => {
  sent = [];
  vi.stubGlobal("window", { dispatchEvent: () => true });
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (init?.method)
      sent.push({
        method: init.method,
        url,
        body: JSON.parse(String(init.body)),
      });
    return Response.json(ANSWERS[url] ?? {});
  });
});

async function page() {
  const p = mount(SwapsPage);
  await p.settle();
  return p;
}

describe("Deny on the swaps page", () => {
  it("asks first; only Confirm Denial sends it, with the reason", async () => {
    const p = await page();
    const press = async () => {
      const table = open(p.get(SwapTable));
      const more = table.get(RowActions).props.more as {
        label: string;
        onClick: () => void;
      }[];
      more.find((m) => m.label === "Deny")!.onClick();
      await p.settle();
    };
    await press();
    expect(sent).toEqual([]);
    const asked = () => p.get(DenySwapDialog);
    expect(asked().props).toMatchObject({
      requester: { name: "Ann Test", canSignIn: true },
      colleague: { name: "Bea Test", canSignIn: false },
      error: null,
    });

    act(asked(), "onCancel");
    await p.settle();
    expect(p.has(DenySwapDialog)).toBe(false);
    expect(sent).toEqual([]);

    await press();
    const form = open(open(asked()).get(DenySwapForm));
    act(form.get(Textarea), "onChange", {
      target: { value: " Too few seniors " },
    });
    await form.settle();
    act(form.get(Button, "Confirm Denial"), "onClick");
    await p.settle();
    expect(sent).toMatchObject([
      {
        method: "PUT",
        url: "/api/swap-requests/s1",
        body: { status: "denied", denialReason: "Too few seniors" },
      },
    ]);
    expect(p.has(DenySwapDialog)).toBe(false);
  });
});

describe("the Log Swap Request window", () => {
  async function filled() {
    const p = await page();
    act(p.get(Button, "Log Swap Request"), "onClick");
    await p.settle();
    const picker = (id: string) => p.get(StaffPicker, (e) => e.props.id === id);
    act(picker("swap-requesting-staff"), "onChange", "ann");
    await p.settle();
    act(p.get(Select), "onValueChange", "a1");
    await p.settle();
    act(picker("swap-target-staff"), "onChange", "bea");
    await p.settle();
    return p;
  }

  it("says which shifts are in a draft, in both lists", async () => {
    const p = await filled();
    const items = p.all().filter((e) => e.type === SelectItem);
    expect(items.map(textOf)).toEqual([
      "Fri, Jan 8 — Day Shift (07:00–19:00), January, draft",
      "Sat, Jan 9 — Day Shift (07:00–19:00)",
      "Sun, Jan 10 — Day Shift (07:00–19:00), January, draft",
    ]);
  });

  it("says what happens next, for these two nurses and the box as it is ticked", async () => {
    const p = await filled();
    expect(p.text()).toContain("Ann Test is asked to confirm on the phone.");
    expect(p.text()).toContain("Bea Test has no sign-in to this app");
    act(
      p.get("input", (e) => e.props.type === "checkbox"),
      "onChange",
      { target: { checked: true } },
    );
    await p.settle();
    expect(p.text()).toContain(
      "The request is ready for your approval as soon as you save it.",
    );
    expect(p.text()).not.toContain("is asked to confirm on the phone");
  });
});
