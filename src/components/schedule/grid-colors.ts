/**
 * Border colours of a shift cell in the schedule grid. The grid
 * (`schedule-grid.tsx`) and its legend (`grid-legend.tsx`) both read these, so
 * the legend cannot drift from what the grid draws.
 */
export const GRID_BORDER = {
  ruleBroken: "border-red-400",
  fairnessFlag: "border-yellow-400",
  extraStaff: "border-blue-400",
  fullyStaffed: "border-green-400",
  shortOrNoCharge: "border-orange-300",
  empty: "border-border",
} as const;
