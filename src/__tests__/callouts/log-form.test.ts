/**
 * The Log a Callout window starts empty every time. The walk through the app
 * found the last nurse, shift and details still in it after a callout was saved
 * (1.37.0). The page itself is run: a callout is entered and saved, and the
 * window opened again.
 */
import { beforeEach, expect, it, vi } from "vitest";
import CalloutsPage from "@/app/callouts/page";
import { StaffPicker } from "@/components/staff/staff-picker";
import { Button } from "@/components/ui/button";
import { Dialog, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { act, elementsIn, mount, textOf } from "../helpers/page-harness";

vi.mock("@/components/ui/toast", () => ({
  useToast: () => ({ addToast: () => {} }),
}));
vi.mock("@/lib/onboarding/use-onboarding", () => ({
  useOnboarding: () => ({ practice: null }),
}));
vi.mock("@/lib/use-auto-refresh", () => ({ useAutoRefresh: () => {} }));

const ANSWERS: Record<string, unknown> = {
  "/api/callouts": [],
  "/api/schedules": [{ id: "jan", status: "published" }],
  "/api/schedules/jan": {
    id: "jan",
    name: "January",
    shifts: [
      {
        id: "s1",
        date: "2027-01-08",
        name: "Day Shift",
        assignments: [
          {
            id: "a1",
            staffId: "ann",
            staffFirstName: "Ann",
            staffLastName: "Test",
            staffRole: "RN",
            staffHomeUnit: "ICU",
            status: "assigned",
          },
        ],
      },
    ],
  },
  "/api/callouts/c1": { escalationOptions: [] },
};
let saved: unknown[];
let refuse: boolean;

beforeEach(() => {
  saved = [];
  refuse = false;
  vi.stubGlobal("window", { dispatchEvent: () => true });
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (init?.method !== "POST") return Response.json(ANSWERS[url] ?? {});
    saved.push(JSON.parse(String(init.body)));
    return refuse
      ? Response.json({ error: "Already called out." }, { status: 409 })
      : Response.json(
          { callout: { id: "c1" }, escalationOptions: [] },
          { status: 201 },
        );
  });
});

async function page() {
  const p = mount(CalloutsPage);
  await p.settle();
  const dialog = () =>
    p.get(Dialog, (e) =>
      elementsIn(e).some(
        (x) => x.type === DialogTitle && textOf(x) === "Log a Callout",
      ),
    );
  const inside = (type: unknown) =>
    elementsIn(dialog()).filter((e) => e.type === type);
  const press = async (button: () => ReturnType<typeof inside>[number]) => {
    act(button(), "onClick");
    await p.settle();
  };
  return {
    isOpen: () => dialog().props.open,
    /** The page's own button, before the one in the window. */
    openIt: () =>
      press(
        () =>
          p
            .all()
            .filter((e) => e.type === Button && textOf(e) === "Log Callout")[0],
      ),
    save: () =>
      press(() => inside(Button).find((e) => textOf(e) === "Log Callout")!),
    cancel: () =>
      press(() => inside(Button).find((e) => textOf(e) === "Cancel")!),
    async fill() {
      act(inside(Select)[0], "onValueChange", "jan");
      await p.settle();
      act(inside(StaffPicker)[0], "onChange", "ann");
      await p.settle();
      act(inside(Select)[1], "onValueChange", "a1");
      act(inside(Select)[2], "onValueChange", "no_show");
      act(inside(Input)[0], "onChange", { target: { value: "Flat tyre" } });
      await p.settle();
    },
    /** What the window holds: the lists, the nurse, the details. */
    form: () => ({
      lists: inside(Select).map((e) => e.props.value),
      nurse: inside(StaffPicker).map((e) => e.props.value),
      details: inside(Input).map((e) => e.props.value),
    }),
  };
}

const EMPTY = { lists: ["", "sick"], nurse: [], details: [""] };
const FILLED = {
  lists: ["jan", "a1", "no_show"],
  nurse: ["ann"],
  details: ["Flat tyre"],
};

it("is empty again after a callout is saved", async () => {
  const p = await page();
  await p.openIt();
  expect(p.form()).toEqual(EMPTY);
  await p.fill();
  expect(p.form()).toEqual(FILLED);
  await p.save();
  expect(saved).toEqual([
    {
      assignmentId: "a1",
      staffId: "ann",
      shiftId: "s1",
      reason: "no_show",
      reasonDetail: "Flat tyre",
    },
  ]);
  expect(p.isOpen()).toBe(false);
  await p.openIt();
  expect(p.isOpen()).toBe(true);
  expect(p.form()).toEqual(EMPTY);
});

it("is empty again after Cancel, and keeps what was entered when the save is refused", async () => {
  const p = await page();
  await p.openIt();
  await p.fill();
  refuse = true;
  await p.save();
  expect(p.isOpen()).toBe(true);
  expect(p.form()).toEqual(FILLED);
  await p.cancel();
  await p.openIt();
  expect(p.form()).toEqual(EMPTY);
});
