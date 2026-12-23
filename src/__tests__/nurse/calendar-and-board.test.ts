/** What the calendars draw, the open-shift cards, and the demo strip's pages. */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { StaffDayMarks } from "@/components/staff/staff-calendar";
import { NurseMonthCalendar } from "@/components/nurse/nurse-month-calendar";
import { boardCards, type BoardShift } from "@/lib/nurse/board-shifts";
import {
  calendarMarks,
  leftShiftNote,
  type NurseShift,
} from "@/lib/nurse/schedule-helpers";
import { showsDemoBanner } from "@/lib/layout/chrome";
import { postedSchedules } from "@/lib/callout/posted-schedules";

const shift = (status: string, assignmentId = status) =>
  ({ assignmentId, status, shiftType: "night" }) as NurseShift;
const kinds = (shifts: NurseShift[], leave: unknown = null) =>
  calendarMarks({ shifts, leave }).map((m) => m.kind);

describe("the calendars", () => {
  it("draw as a shift only one she works", () => {
    expect(
      kinds(
        ["cancelled", "called_out", "swapped", "assigned", "confirmed"].map(
          (s) => shift(s),
        ),
      ),
    ).toEqual(["shift", "shift", "calledOut", "givenAway", "takenOff"]);
  });

  it("show only the leave on a day her shift was released for it", () => {
    expect(kinds([shift("cancelled")], { leaveType: "vacation" })).toEqual([]);
  });

  it("name a shift given away in a swap, never as a shift (founder's list, item 58)", () => {
    const given = shift("swapped");
    const month = renderToStaticMarkup(
      createElement(NurseMonthCalendar, {
        currentMonth: new Date(2027, 0, 15),
        days: [{ date: "2027-01-08", shifts: [given], leave: null }],
        onPrevMonth: () => {},
        onNextMonth: () => {},
        onSelectShift: () => {},
      }),
    );
    expect(month).toContain("Given away");
    expect(month.match(/Night/g)).toHaveLength(1); // the legend
    const managers = renderToStaticMarkup(
      createElement(StaffDayMarks, {
        marks: calendarMarks({ shifts: [given as never], leave: null }),
      }),
    );
    expect(managers).toContain("Given away");
    expect(kinds([given], { leaveType: "vacation" })).toEqual([]);
  });

  it("opened, it says that it is not hers, and offers no time off", () => {
    expect(leftShiftNote(shift("swapped"))).toEqual({
      badge: "Given away",
      text: "You gave this shift away in a swap your manager approved. You do not work it.",
    });
    expect(leftShiftNote(shift("called_out"))?.badge).toBe("Called out");
    expect(leftShiftNote(shift("cancelled"))?.badge).toBe("Taken off");
    expect(leftShiftNote(shift("assigned"))).toBeNull();
  });

  it("the nurse's month: leave day without a Night chip, call-out by name", () => {
    const html = renderToStaticMarkup(
      createElement(NurseMonthCalendar, {
        currentMonth: new Date(2027, 0, 15),
        days: [
          {
            date: "2027-01-05",
            shifts: [shift("cancelled")],
            leave: { leaveType: "vacation" } as never,
          },
          { date: "2027-01-08", shifts: [shift("called_out")], leave: null },
        ],
        onPrevMonth: () => {},
        onNextMonth: () => {},
        onSelectShift: () => {},
      }),
    );
    expect(html).toContain("Vac");
    expect(html).toContain("Called out");
    expect(html.match(/Night/g)).toHaveLength(1); // the legend
  });
});

describe("the open-shift cards", () => {
  const post = (id: string, over: Partial<BoardShift> = {}): BoardShift => ({
    id,
    shiftId: "s1",
    date: "2027-01-05",
    shiftType: "day",
    shiftName: "Day Shift",
    startTime: "07:00",
    endTime: "19:00",
    unit: "ICU",
    role: "RN",
    priority: "normal",
    interested: false,
    interestCount: 0,
    ...over,
  });

  it("two places of one role on one shift are one card with both postings", () => {
    const cards = boardCards([
      post("a", { interested: true, interestCount: 1 }),
      post("b", { priority: "urgent" }),
      post("c", { role: "CNA" }),
      post("d", { shiftId: "s2" }),
    ]);
    expect(cards.map((c) => c.postingIds)).toEqual([["a", "b"], ["c"], ["d"]]);
    // Her hand is on one of the two, so the card still asks for the other.
    expect(cards[0]).toMatchObject({
      interested: false,
      withoutHer: ["b"],
      priority: "urgent",
      interestCount: 1,
    });
  });
});

it("nurse pages do not ask whether this is the demo", () => {
  expect(["/my", "/my/swaps"].map(showsDemoBanner)).toEqual([false, false]);
  expect(["/", "/login", "/mybook"].map(showsDemoBanner)).toEqual([
    true,
    true,
    true,
  ]);
});

it("callouts are logged on posted schedules only", () => {
  expect(
    postedSchedules(
      ["draft", "published", "archived"].map((status) => ({ status })),
    ),
  ).toEqual([{ status: "published" }]);
});
