/** One row for each list a manager works from, as the pages read them. */
import type { CalloutRow } from "@/components/callouts/callout-table";
import type { LeaveRow } from "@/components/leave/leave-table";
import type { OpenShiftTableRow } from "@/components/open-shifts/open-shift-table";
import type { StaffTable } from "@/components/staff/staff-table";
import type { SwapRow } from "@/components/swaps/swap-table";

export const leaveRow = (over: Partial<LeaveRow>): LeaveRow => ({
  id: "a",
  staffFirstName: "Owen",
  staffLastName: "Gallagher",
  leaveType: "vacation",
  startDate: "2027-01-04",
  endDate: "2027-01-06",
  status: "pending",
  notes: null,
  reason: "Visiting family out of state, tickets are already booked",
  submittedAt: "2026-12-20T15:04:00.000Z",
  approvedAt: null,
  denialReason: null,
  ...over,
});

export const calloutRow = (over: Partial<CalloutRow>): CalloutRow => ({
  id: "a",
  staffFirstName: "Carlos",
  staffLastName: "Mendez",
  shiftDate: "2026-12-28",
  shiftName: "Night Shift",
  reason: "family_emergency",
  reasonDetail: "Child sick at school, called at 5:30 am and will call again",
  calledOutAt: "2026-12-27T11:30:00.000Z",
  status: "open",
  escalationStepsTaken: null,
  coveredBy: null,
  lapsed: false,
  replacementStaffId: null,
  replacementSource: null,
  replacementFirstName: null,
  replacementLastName: null,
  scheduleArchived: false,
  ...over,
});

export const openShiftRow = (
  over: Partial<OpenShiftTableRow>,
): OpenShiftTableRow => ({
  id: "a",
  shiftDate: "2027-01-09",
  shiftName: "Day Shift",
  startTime: "07:00",
  endTime: "19:00",
  unit: "Med-Surg",
  originalStaffFirstName: "Denise",
  originalStaffLastName: "Walker",
  reason: "leave_approved",
  priority: "normal",
  status: "pending_approval",
  recommendations: [
    {
      staffId: "s",
      staffName: "Amanda Foster",
      source: "float",
      reasons: ["Float pool nurse, trained for this unit, no overtime"],
    },
  ],
  interests: [],
  ...over,
});

export const swapRow = (over: Partial<SwapRow>): SwapRow => ({
  id: "a",
  requestingStaffId: "r",
  targetStaffId: "t",
  targetAssignmentId: "x",
  status: "pending",
  notes: "Swapping for my child's birthday party on that Wednesday evening",
  validationNotes: null,
  denialReason: null,
  requestor: { firstName: "James", lastName: "Wilson" },
  target: { firstName: "Patricia", lastName: "Hernandez" },
  requestorShiftDate: "2027-01-13",
  targetShiftDate: "2027-01-15",
  ...over,
});

type StaffRow = Parameters<typeof StaffTable>[0]["staff"][number];
export const staffRow = (over: Partial<StaffRow>): StaffRow => ({
  id: "a",
  firstName: "Patricia",
  lastName: "Hernandez",
  role: "RN",
  employmentType: "full_time",
  fte: 0.9,
  hourlyRate: null,
  icuCompetencyLevel: 4,
  isChargeNurseQualified: true,
  reliabilityRating: 4,
  homeUnit: "Med-Surg",
  crossTrainedUnits: ["ICU", "ER"],
  weekendExempt: true,
  voluntaryFlexAvailable: true,
  isActive: true,
  ...over,
});
