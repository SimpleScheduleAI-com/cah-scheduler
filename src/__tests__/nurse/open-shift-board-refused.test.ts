/**
 * A nurse raises her hand on a board that is out of date (browser test of
 * 1.37.3): she is told why it was refused, and the card goes away at once; it
 * stayed until the page was loaded again.
 */
import { beforeEach, expect, it, vi } from "vitest";
import { OpenShiftBoard } from "@/components/nurse/open-shift-board";
import { Button } from "@/components/ui/button";
import { act, mount } from "../helpers/page-harness";

const toasts = vi.hoisted(() => [] as { description?: string }[]);
vi.mock("@/components/ui/toast", () => ({
  useToast: () => ({ addToast: (t: object) => toasts.push(t) }),
}));
vi.mock("@/lib/use-auto-refresh", () => ({ useAutoRefresh: () => {} }));

const WHY = "This shift is not open any more: the schedule changed.";
const card = (id: string, date: string) => ({
  id,
  shiftId: `shift-${id}`,
  date,
  shiftType: "day",
  shiftName: "Day Shift",
  startTime: "07:00",
  endTime: "19:00",
  unit: "Med-Surg",
  role: "RN",
  priority: "normal",
  interested: false,
  interestCount: 0,
});
let board: object[];

beforeEach(() => {
  toasts.length = 0;
  board = [card("gone", "2027-01-14"), card("stays", "2027-01-15")];
  vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) => {
    if (init?.method !== "POST") return Response.json(board);
    // The schedule changed since she opened the page.
    board = board.slice(1);
    return Response.json({ error: WHY }, { status: 409 });
  });
});

it("says why and takes the card away; the other card stays", async () => {
  const p = mount(OpenShiftBoard);
  await p.settle();
  expect(p.text()).toContain("Thu, Jan 14");
  const first = p
    .all()
    .find((e) => e.type === Button && e.props.children === "I'm interested")!;
  act(first, "onClick");
  await p.settle();
  expect(toasts).toMatchObject([{ description: WHY }]);
  expect(p.text()).not.toContain("Thu, Jan 14");
  expect(p.text()).toContain("Fri, Jan 15");
});
