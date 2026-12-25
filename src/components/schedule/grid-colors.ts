import type { ShiftState } from "@/lib/schedules/shift-state";

/**
 * Border colours of a shift cell in the schedule grid. The grid
 * (`schedule-grid.tsx`), the "By nurse" grid (`nurse-grid.tsx`) and their legends
 * all read these, so a legend cannot drift from what its grid draws.
 */
export const GRID_BORDER = {
  ruleBroken: "border-red-400",
  fairnessFlag: "border-yellow-400",
  extraStaff: "border-blue-400",
  fullyStaffed: "border-green-400",
  shortOrNoCharge: "border-orange-300",
  empty: "border-border",
} as const satisfies Record<ShiftState, string>;
