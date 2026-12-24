/**
 * The swaps page itself: that Deny asks first and sends nothing until it is
 * confirmed (1.37.0), and that the manager cannot ask for a swap or agree to one
 * in a nurse's place (1.37.1). The words are tested in window-words.test.ts;
 * here, that the page uses them.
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
import { Select } from "@/components/ui/select";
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
const ANSWERS: Record<string, unknown> = {
  "/api/swap-requests": [swap],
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

describe("a swap is asked for and agreed to by the nurses", () => {
  it("has no way to enter one: a line says where it is done", async () => {
    const p = await page();
    expect(p.text()).toContain(
      "Nurses ask for and agree to swaps on their own pages. A swap comes here when both have agreed.",
    );
    expect(p.text()).not.toContain("Log Swap Request");
    expect(p.has(StaffPicker)).toBe(false);
    expect(p.has(Select)).toBe(false);
    expect(p.has("input")).toBe(false);
    expect(
      p
        .all()
        .filter((e) => e.type === Button)
        .map(textOf),
    ).toEqual(["All", "Pending1", "Approved", "Denied", "Close"]);
  });

  it("Review says who is awaited, and offers no yes in her place", async () => {
    const message =
      "Bea Test has not agreed to this swap yet. It can be approved once Bea accepts.";
    ANSWERS["/api/swap-requests/s1/validate"] = {
      valid: false,
      violations: [],
      effects: ["Ann Test takes the Day Shift."],
      notAgreed: {
        message,
        waitingFor: [{ staffId: "bea", name: "Bea Test" }],
      },
    };
    const p = await page();
    act(p.get(SwapTable), "onReview", swap);
    await p.settle();
    expect(p.text()).toContain(message);
    expect(p.text()).not.toMatch(/Record that|agreed$/);
    const buttons = p
      .all()
      .filter((e) => e.type === Button)
      .map(textOf);
    expect(buttons.slice(4)).toEqual(["Close"]);
    expect(sent).toEqual([]);
  });
});
