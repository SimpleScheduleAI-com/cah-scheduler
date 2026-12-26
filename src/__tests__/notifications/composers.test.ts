/**
 * Unit tests for the pure notification composers in
 * src/lib/notifications/notify.ts. These build the title/body/href for each
 * event — the wording is what tends to regress, so it is worth pinning.
 * The composers import nothing and touch no DB.
 */
import { describe, it, expect, vi } from "vitest";
import {
  composeSchedulePublished,
  composeSwapRequested,
  composeSwapResponse,
  composeSwapDecided,
  composeLeaveDecided,
  composeCalloutPosted,
  composeAssignmentAmended,
  composeOpenShiftDecided,
  composeOpenShiftPosted,
  insertNotification,
  composeSwapProposed,
  composeSwapVoided,
} from "@/lib/notifications/notify";

describe("composeSchedulePublished", () => {
  it("targets the staffId with schedule name + date range and href /my", () => {
    const d = composeSchedulePublished({
      staffId: "staff-1",
      scheduleName: "March 2026",
      startDate: "2026-03-01",
      endDate: "2026-03-31",
    });
    expect(d.staffId).toBe("staff-1");
    expect(d.type).toBe("schedule_published");
    expect(d.title).toBe("New schedule published");
    expect(d.body).toBe("March 2026: Mar 1 – Mar 31, 2026");
    expect(d.href).toBe("/my");
  });
});

describe("composeSwapRequested", () => {
  it("names the requester and shows both shift dates, href /my/swaps", () => {
    const d = composeSwapRequested({
      targetStaffId: "target-1",
      requesterName: "Maria Garcia",
      requesterShiftDate: "2026-03-10",
      targetShiftDate: "2026-03-12",
    });
    expect(d.staffId).toBe("target-1");
    expect(d.type).toBe("swap_requested");
    expect(d.title).toBe("Swap request from Maria Garcia");
    expect(d.body).toBe("Tue, Mar 10 ↔ Thu, Mar 12");
    expect(d.href).toBe("/my/swaps");
  });

  it("falls back to friendly text when a shift date is missing", () => {
    const d = composeSwapRequested({
      targetStaffId: "target-1",
      requesterName: "Maria Garcia",
      requesterShiftDate: null,
      targetShiftDate: null,
    });
    expect(d.body).toBe("their shift ↔ your shift");
  });
});

describe("composeSwapResponse", () => {
  it("accept notifies the requester with awaiting-manager wording", () => {
    const d = composeSwapResponse({
      requestingStaffId: "req-1",
      targetName: "Maria Garcia",
      action: "accept",
    });
    expect(d.staffId).toBe("req-1");
    expect(d.type).toBe("swap_response");
    expect(d.title).toBe("Maria Garcia accepted your swap");
    expect(d.body).toContain("awaiting manager approval");
    expect(d.href).toBe("/my/swaps");
  });

  it("decline notifies the requester", () => {
    const d = composeSwapResponse({
      requestingStaffId: "req-1",
      targetName: "Maria Garcia",
      action: "decline",
    });
    expect(d.title).toBe("Maria Garcia declined your swap");
    expect(d.body).toContain("declined");
  });
});

describe("composeSwapDecided", () => {
  it("approved outcome", () => {
    const d = composeSwapDecided({ staffId: "s1", outcome: "approved" });
    expect(d.type).toBe("swap_decided");
    expect(d.title).toBe("Swap approved");
    expect(d.href).toBe("/my/swaps");
  });

  it("denied outcome", () => {
    const d = composeSwapDecided({ staffId: "s1", outcome: "denied" });
    expect(d.title).toBe("Swap denied");
  });
});

describe("no message holds a raw date", () => {
  it("whichever composer writes it", () => {
    const d = "2027-01-16";
    const e = "2027-01-20";
    const drafts = [
      composeSchedulePublished({
        staffId: "s",
        scheduleName: "ICU",
        startDate: d,
        endDate: e,
      }),
      composeSwapRequested({
        targetStaffId: "s",
        requesterName: "Ann",
        requesterShiftDate: d,
        targetShiftDate: e,
      }),
      composeSwapProposed({
        requestingStaffId: "s",
        colleagueName: "Bea",
        requesterShiftDate: d,
        targetShiftDate: e,
      }),
      composeSwapVoided({
        staffId: "s",
        swaps: [{ requesterShiftDate: d, targetShiftDate: e }],
        why: "she is on leave",
      }),
      composeLeaveDecided({
        staffId: "s",
        outcome: "approved",
        startDate: d,
        endDate: e,
      }),
      composeOpenShiftPosted({
        staffId: "s",
        openShiftId: "o",
        date: d,
        shiftLabel: "Day",
        unit: "ICU",
      }),
      composeAssignmentAmended({
        staffId: "s",
        change: "added",
        date: d,
        shiftLabel: "Day",
        unit: "ICU",
        reason: "cover",
      }),
    ];
    for (const { body } of drafts) {
      expect(body).toContain("Jan 16");
      expect(body).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    }
  });
});

describe("composeLeaveDecided", () => {
  it("approved leave shows the date range and href /my/leave", () => {
    const d = composeLeaveDecided({
      staffId: "s1",
      outcome: "approved",
      startDate: "2026-04-01",
      endDate: "2026-04-05",
    });
    expect(d.type).toBe("leave_decided");
    expect(d.title).toBe("Leave approved");
    expect(d.body).toBe("Wed, Apr 1 – Sun, Apr 5");
    expect(d.href).toBe("/my/leave");
  });

  it("denied leave", () => {
    const d = composeLeaveDecided({
      staffId: "s1",
      outcome: "denied",
      startDate: "2026-04-01",
      endDate: "2026-04-05",
    });
    expect(d.title).toBe("Leave denied");
    expect(d.body).toBe("Wed, Apr 1 – Sun, Apr 5");
  });

  it("denied leave says why, after the dates; an approval never does", () => {
    const about = {
      staffId: "s1",
      startDate: "2026-04-01",
      endDate: "2026-04-05",
      denialReason: "Short staffed",
    };
    expect(composeLeaveDecided({ ...about, outcome: "denied" }).body).toBe(
      "Wed, Apr 1 – Sun, Apr 5. Denied: Short staffed",
    );
    expect(composeLeaveDecided({ ...about, outcome: "approved" }).body).toBe(
      "Wed, Apr 1 – Sun, Apr 5",
    );
  });
});

describe("insertNotification", () => {
  it("passes the draft fields through to db.insert(table).values(row).run()", () => {
    const run = vi.fn();
    const values = vi.fn(() => ({ run }));
    const insert = vi.fn(() => ({ values }));
    const fakeDb = { insert };
    const table = { __table: "notification" };

    insertNotification(fakeDb, table, {
      staffId: "s1",
      type: "swap_decided",
      title: "Swap approved",
      body: "b",
      href: "/my/swaps",
    });

    expect(insert).toHaveBeenCalledWith(table);
    expect(values).toHaveBeenCalledWith({
      staffId: "s1",
      type: "swap_decided",
      title: "Swap approved",
      body: "b",
      href: "/my/swaps",
    });
    expect(run).toHaveBeenCalledOnce();
  });
});

describe("composeCalloutPosted", () => {
  it("is an urgent notice pointing the nurse at the manager (no board row to raise a hand on)", () => {
    const d = composeCalloutPosted({
      staffId: "staff-9",
      date: "2026-09-17",
      shiftLabel: "Night",
      unit: "ICU",
      daysUntilShift: 4,
    });
    expect(d.staffId).toBe("staff-9");
    expect(d.type).toBe("callout_posted");
    expect(d.title).toBe("Urgent: shift needs coverage");
    expect(d.body).toContain("Night on Thu, Sep 17 (ICU)");
    expect(d.body).toContain("in 4 days");
    expect(d.body).toContain("Tell your manager");
    expect(d.href).toBe("/my");
  });

  it("says 'tomorrow' for a one-day-out shift", () => {
    const d = composeCalloutPosted({
      staffId: "s",
      date: "2026-09-14",
      shiftLabel: "Day",
      unit: "ER",
      daysUntilShift: 1,
    });
    expect(d.body).toContain("is tomorrow");
    expect(d.body).not.toContain("in 1 days");
  });
});

describe("composeAssignmentAmended", () => {
  it("added: names the shift, unit and the manager's reason", () => {
    const d = composeAssignmentAmended({
      staffId: "staff-2",
      change: "added",
      date: "2026-09-20",
      shiftLabel: "Day",
      unit: "ICU",
      reason: "Covering approved leave",
    });
    expect(d.type).toBe("assignment_amended");
    expect(d.title).toBe("You were added to a published shift");
    expect(d.body).toBe(
      "Day on Sun, Sep 20 (ICU). Reason: Covering approved leave",
    );
    expect(d.href).toBe("/my");
  });

  it("removed: distinct title, same body shape", () => {
    const d = composeAssignmentAmended({
      staffId: "staff-2",
      change: "removed",
      date: "2026-09-20",
      shiftLabel: "Night",
      unit: "ICU",
      reason: "Low census",
    });
    expect(d.title).toBe("You were removed from a published shift");
    expect(d.body).toBe("Night on Sun, Sep 20 (ICU). Reason: Low census");
  });
});

describe("composeOpenShiftPosted", () => {
  it("links to the schedule page and names the posting it is about", () => {
    const d = composeOpenShiftPosted({
      staffId: "s1",
      openShiftId: "os-1",
      date: "2027-02-20",
      shiftLabel: "Night Shift",
      unit: "Med-Surg",
    });
    expect(d.type).toBe("open_shift_posted");
    expect(d.href).toBe("/my?openShift=os-1");
    expect(d.body).toContain("Night Shift on Sat, Feb 20 (Med-Surg)");
  });
});

describe("composeOpenShiftDecided: who hears what", () => {
  const decide = (
    over: Partial<Parameters<typeof composeOpenShiftDecided>[0]>,
  ) =>
    composeOpenShiftDecided({
      outcome: "filled",
      assignedStaffId: null,
      originalStaffId: "away",
      raisedHandStaffIds: [],
      date: "2027-02-20",
      shiftLabel: "Night Shift",
      unit: "Med-Surg",
      ...over,
    });
  const SHIFT = "Night Shift on Sat, Feb 20 (Med-Surg)";
  const picked = (staffId: string) => ({
    staffId,
    type: "open_shift_decided",
    title: "You were picked for an open shift",
    body: `${SHIFT}. Your manager assigned you to this shift.`,
    href: "/my",
  });
  const covered = (staffId: string) => ({
    staffId,
    type: "open_shift_decided",
    title: "Open shift filled",
    body: `${SHIFT} has been covered. Thank you for being available.`,
    href: "/my",
  });

  it("a picked nurse who raised a hand hears once, that she was picked", () => {
    expect(
      decide({ assignedStaffId: "ann", raisedHandStaffIds: ["ann"] }),
    ).toEqual([picked("ann")]);
  });

  it("a picked nurse who did not raise a hand hears the same", () => {
    expect(decide({ assignedStaffId: "ann" })).toEqual([picked("ann")]);
  });

  it("a volunteer who was not picked hears it is covered, with thanks", () => {
    expect(
      decide({ assignedStaffId: "ann", raisedHandStaffIds: ["ann", "bea"] }),
    ).toEqual([picked("ann"), covered("bea")]);
  });

  it("the nurse whose shift it was hears nothing, in every outcome", () => {
    for (const outcome of ["filled", "not_needed"] as const) {
      expect(
        decide({
          outcome,
          assignedStaffId: "away",
          raisedHandStaffIds: ["away"],
        }),
      ).toEqual([]);
    }
  });

  it("a request closed while the shift may still be short says that and nothing more (1.41.8)", () => {
    const again = "If cover is asked for again, you will see a new request.";
    for (const [outcome, body] of [
      [
        "schedule_changed",
        `${SHIFT}: this request was closed because the schedule for that date was changed. ${again}`,
      ],
      [
        "request_cancelled",
        `${SHIFT}: your manager closed this request. ${again}`,
      ],
    ] as const)
      expect(decide({ outcome, raisedHandStaffIds: ["bea"] })).toEqual([
        { ...covered("bea"), title: "Open shift request closed", body },
      ]);
  });

  it("not needed: a volunteer hears it no longer needs cover", () => {
    expect(
      decide({ outcome: "not_needed", raisedHandStaffIds: ["bea"] }),
    ).toEqual([
      {
        ...covered("bea"),
        title: "Open shift no longer needs cover",
        body: `${SHIFT} no longer needs cover. Thank you for being available.`,
      },
    ]);
  });

  it("nobody volunteered and nobody assigned: no messages", () => {
    expect(decide({ outcome: "filled" })).toEqual([]);
    expect(decide({ outcome: "not_needed" })).toEqual([]);
  });
});
