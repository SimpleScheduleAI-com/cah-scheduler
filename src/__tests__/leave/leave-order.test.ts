/** The order of the Leave page's list: by default, and by each column. */
import { describe, it, expect } from "vitest";
import { defaultLeaveOrder, sortLeave } from "@/lib/leave/leave-order";
import { leaveRow } from "../helpers/list-rows";

const TODAY = "2027-03-10";

const row = (
  id: string,
  over: Parameters<typeof leaveRow>[0] = {},
): ReturnType<typeof leaveRow> =>
  leaveRow({ id, staffFirstName: id, staffLastName: "X", ...over });

const approved = (id: string, startDate: string, endDate = startDate) =>
  row(id, {
    status: "approved",
    approvedAt: "2027-01-01T00:00:00.000Z",
    startDate,
    endDate,
  });

const ids = (rows: { id: string }[]) => rows.map((r) => r.id);

describe("the default order", () => {
  it("puts pending first, then what has not ended, then what has", () => {
    const rows = [
      approved("ended-old", "2027-01-01", "2027-01-03"),
      row("denied-next", {
        status: "denied",
        startDate: "2027-04-01",
        endDate: "2027-04-02",
      }),
      approved("ended-new", "2027-03-01", "2027-03-09"),
      approved("ends-today", "2027-03-08", TODAY),
      row("cancelled-later", {
        status: "denied",
        approvedAt: "2027-01-01T00:00:00.000Z",
        startDate: "2027-05-01",
        endDate: "2027-05-02",
      }),
      row("pending-late", { startDate: "2027-06-01", endDate: "2027-06-01" }),
      row("pending-past", { startDate: "2027-02-01", endDate: "2027-02-02" }),
      approved("approved-soon", "2027-03-15", "2027-03-16"),
    ];
    expect(ids(defaultLeaveOrder(rows, TODAY))).toEqual([
      "pending-past",
      "pending-late",
      "ends-today",
      "approved-soon",
      "denied-next",
      "cancelled-later",
      "ended-new",
      "ended-old",
    ]);
  });

  it("breaks ties by name, and leaves the list given alone", () => {
    const rows = [row("bea"), row("ann")];
    expect(ids(defaultLeaveOrder(rows, TODAY))).toEqual(["ann", "bea"]);
    expect(ids(rows)).toEqual(["bea", "ann"]);
  });
});

describe("sorting by a column", () => {
  it("Staff, both ways", () => {
    const rows = [row("bea"), row("cy"), row("ann")];
    expect(ids(sortLeave(rows, "staff", "asc"))).toEqual(["ann", "bea", "cy"]);
    expect(ids(sortLeave(rows, "staff", "desc"))).toEqual(["cy", "bea", "ann"]);
  });

  it("Leave, by first day then last day, both ways", () => {
    const rows = [
      row("c", { startDate: "2027-04-02", endDate: "2027-04-02" }),
      row("b", { startDate: "2027-04-01", endDate: "2027-04-05" }),
      row("a", { startDate: "2027-04-01", endDate: "2027-04-01" }),
    ];
    expect(ids(sortLeave(rows, "leave", "asc"))).toEqual(["a", "b", "c"]);
    expect(ids(sortLeave(rows, "leave", "desc"))).toEqual(["c", "b", "a"]);
  });

  it("Submitted, by time across both stored formats, both ways", () => {
    const rows = [
      row("late", { submittedAt: "2027-01-02 09:00:00" }),
      row("early", { submittedAt: "2027-01-01T23:00:00.000Z" }),
      row("mid", { submittedAt: "2027-01-02 01:00:00" }),
    ];
    expect(ids(sortLeave(rows, "submitted", "asc"))).toEqual([
      "early",
      "mid",
      "late",
    ]);
    expect(ids(sortLeave(rows, "submitted", "desc"))).toEqual([
      "late",
      "mid",
      "early",
    ]);
  });

  it("Status: pending, approved, denied, cancelled, both ways", () => {
    const rows = [
      row("cancelled", {
        status: "denied",
        approvedAt: "2027-01-01T00:00:00.000Z",
      }),
      row("denied", { status: "denied" }),
      approved("approved", "2027-04-01"),
      row("pending"),
    ];
    const order = ["pending", "approved", "denied", "cancelled"];
    expect(ids(sortLeave(rows, "status", "asc"))).toEqual(order);
    expect(ids(sortLeave(rows, "status", "desc"))).toEqual(
      [...order].reverse(),
    );
  });

  it("rows that tie stay by first day, then name, in both directions", () => {
    const rows = [
      row("bea", { startDate: "2027-04-01" }),
      row("cy", { startDate: "2027-03-01" }),
      row("ann", { startDate: "2027-04-01" }),
    ];
    for (const direction of ["asc", "desc"] as const)
      expect(ids(sortLeave(rows, "status", direction))).toEqual([
        "cy",
        "ann",
        "bea",
      ]);
  });
});
