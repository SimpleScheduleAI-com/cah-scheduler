"use client";

import { Badge } from "@/components/ui/badge";
import { Avatar } from "@/components/ui/avatar";
import { GRID_BORDER } from "@/components/schedule/grid-colors";
import { format, parseISO } from "date-fns";
import { formatCounts, overQualifiedLine } from "@/lib/staffing/coverage";
import { roleLabel } from "@/lib/staffing/labels";
import type { Coverage } from "@/lib/staffing/coverage";
import type { ShiftNeed } from "@/lib/staffing/need";
import { gridHeaders } from "@/lib/schedules/grid-headers";

interface ShiftAssignment {
  id: string;
  staffId: string;
  status: string;
  /** What cancelled the shift; null unless the status is "cancelled". */
  cancelledBy?: "leave" | "manager" | "other" | null;
  isChargeNurse: boolean;
  isOvertime: boolean;
  staffFirstName: string;
  staffLastName: string;
  staffRole: string;
  staffEmploymentType?: string;
  staffCompetency: number;
}

interface ShiftData {
  id: string;
  date: string;
  shiftType: string;
  name: string;
  startTime?: string;
  endTime?: string;
  requiredStaffCount: number;
  need?: ShiftNeed;
  coverage?: Coverage;
  coverageLine?: string;
  requiresChargeNurse: boolean;
  actualCensus: number | null;
  acuityLevel: "blue" | "green" | "yellow" | "red" | null;
  assignments: ShiftAssignment[];
}

interface RuleViolation {
  ruleId: string;
  ruleName: string;
  ruleType: "hard" | "soft";
  shiftId: string;
  staffId?: string;
  description: string;
  penaltyScore?: number;
}

interface ScheduleGridProps {
  shifts: ShiftData[];
  onShiftClick: (shift: ShiftData) => void;
  onViolationsClick?: (shift: ShiftData, violations: RuleViolation[]) => void;
  violations: Map<string, string[]>;
  violationDetails?: Map<string, RuleViolation[]>;
  softViolations?: Map<string, string[]>;
}

export function ScheduleGrid({
  shifts,
  onShiftClick,
  onViolationsClick,
  violations,
  violationDetails,
  softViolations,
}: ScheduleGridProps) {
  // Group shifts by date
  const dateGroups = new Map<string, ShiftData[]>();
  for (const s of shifts) {
    const list = dateGroups.get(s.date) ?? [];
    list.push(s);
    dateGroups.set(s.date, list);
  }

  const sortedDates = [...dateGroups.keys()].sort();
  const headers = gridHeaders(shifts);

  return (
    <div className="overflow-x-auto rounded-lg border print:overflow-visible print:rounded-none">
      <table className="w-full border-collapse text-sm print:text-xs">
        <thead className="bg-muted/50">
          <tr className="border-b-2 border-primary/20">
            <th className="sticky left-0 bg-muted/50 px-4 py-3 text-left font-semibold print:static print:px-1 print:py-0.5">
              Date
            </th>
            <th className="min-w-62.5 px-4 py-3 text-left font-semibold print:min-w-0 print:px-1 print:py-0.5">
              {headers.day}
            </th>
            <th className="min-w-62.5 px-4 py-3 text-left font-semibold print:min-w-0 print:px-1 print:py-0.5">
              {headers.night}
            </th>
          </tr>
        </thead>
        <tbody>
          {sortedDates.map((date) => {
            const dayShifts = dateGroups.get(date) ?? [];
            const day = dayShifts.find((s) => s.shiftType === "day");
            const night = dayShifts.find((s) => s.shiftType === "night");
            const dateObj = parseISO(date);
            const isWeekend = dateObj.getDay() === 0 || dateObj.getDay() === 6;

            return (
              <tr
                key={date}
                className={`border-b transition-colors hover:bg-accent/20 ${isWeekend ? "bg-blue-50/50 dark:bg-blue-950/20" : ""}`}
              >
                <td
                  className={`sticky left-0 px-4 py-3 font-medium whitespace-nowrap print:static print:px-1 print:py-0.5 print:align-top ${isWeekend ? "bg-blue-50/50 dark:bg-blue-950/20" : "bg-background"}`}
                >
                  <div>{format(dateObj, "EEE, MMM d")}</div>
                  {isWeekend && (
                    <span className="text-xs text-muted-foreground">
                      Weekend
                    </span>
                  )}
                </td>
                {[day, night].map((shiftData, i) => (
                  <td
                    key={i}
                    className="px-2 py-1 print:border-l print:px-1 print:py-0.5 print:align-top"
                  >
                    {shiftData ? (
                      <ShiftCell
                        shift={shiftData}
                        onClick={() => onShiftClick(shiftData)}
                        onViolationsClick={
                          onViolationsClick
                            ? () =>
                                onViolationsClick(
                                  shiftData,
                                  violationDetails?.get(shiftData.id) ?? [],
                                )
                            : undefined
                        }
                        violations={violations.get(shiftData.id) ?? []}
                        softViolationCount={
                          softViolations?.get(shiftData.id)?.length ?? 0
                        }
                      />
                    ) : (
                      <span className="text-muted-foreground">-</span>
                    )}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** "James W." on the screen, the whole name on paper: a printed page has no window to open. */
function PersonName({ first, last }: { first: string; last: string }) {
  return (
    <span className="truncate font-medium print:overflow-visible print:whitespace-normal">
      {first} <span className="print:hidden">{last[0]}.</span>
      <span className="hidden print:inline">{last}</span>
    </span>
  );
}

function ShiftCell({
  shift,
  onClick,
  onViolationsClick,
  violations,
  softViolationCount,
}: {
  shift: ShiftData;
  onClick: () => void;
  onViolationsClick?: () => void;
  violations: string[];
  softViolationCount: number;
}) {
  const activeAssignments = shift.assignments.filter(
    (a) => a.status !== "cancelled",
  );
  const cancelledAssignments = shift.assignments.filter(
    (a) => a.status === "cancelled",
  );
  const staffCount = activeAssignments.length;
  // Coverage comes from the server, by role. A payload without it (older
  // cached response) reads as "not short, no surplus".
  const coverage = shift.coverage;
  const shortTotal = coverage?.shortTotal ?? 0;
  const isShort = shortTotal > 0;
  const isFull = !isShort;
  const surplus = coverage?.surplus ?? 0;
  const isOverstaffed = !isShort && surplus > 0;
  const excessCount = isOverstaffed ? surplus : 0;
  const overQualifiedText =
    !isShort && coverage ? overQualifiedLine(coverage) : null;
  const hasCharge = activeAssignments.some((a) => a.isChargeNurse);
  const hasHardViolations = violations.length > 0;
  const hasSoftViolations = softViolationCount > 0;

  let borderColor: string = GRID_BORDER.empty;
  if (hasHardViolations) {
    borderColor = GRID_BORDER.ruleBroken;
  } else if (hasSoftViolations) {
    borderColor = GRID_BORDER.fairnessFlag;
  } else if (isOverstaffed) {
    borderColor = GRID_BORDER.extraStaff;
  } else if (isFull && (!shift.requiresChargeNurse || hasCharge)) {
    borderColor = GRID_BORDER.fullyStaffed;
  } else if (staffCount > 0) {
    borderColor = GRID_BORDER.shortOrNoCharge;
  }

  return (
    <button
      onClick={onClick}
      className={`w-full rounded-lg border-2 ${borderColor} bg-card p-3 text-left transition-colors duration-200 hover:bg-accent hover:shadow-sm print:border-0 print:p-0`}
    >
      <div className="mb-1 flex items-center justify-between print:mb-0">
        <span className="text-xs text-muted-foreground">
          {shift.coverageLine ??
            `${staffCount}/${shift.requiredStaffCount} staff`}
          {isShort && coverage && (
            <span className="block font-medium text-red-600">
              Short {formatCounts(coverage.short)}
            </span>
          )}
        </span>
        <div className="flex gap-1 print:hidden">
          {hasHardViolations && (
            <Badge
              variant="destructive"
              className="text-[10px] px-1.5 py-0.5 cursor-pointer hover:bg-red-700 flex items-center gap-0.5"
              onClick={(e) => {
                e.stopPropagation();
                onViolationsClick?.();
              }}
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                width="10"
                height="10"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" />
                <path d="M12 9v4" />
                <path d="M12 17h.01" />
              </svg>
              {violations.length}
            </Badge>
          )}
          {hasSoftViolations && (
            <Badge
              className="text-[10px] px-1.5 py-0.5 bg-yellow-500 text-white cursor-pointer hover:bg-yellow-600 flex items-center gap-0.5"
              onClick={(e) => {
                e.stopPropagation();
                onViolationsClick?.();
              }}
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                width="10"
                height="10"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <circle cx="12" cy="12" r="10" />
                <path d="M12 8v4" />
                <path d="M12 16h.01" />
              </svg>
              {softViolationCount}
            </Badge>
          )}
          {isOverstaffed && !hasHardViolations && (
            <Badge className="text-[10px] px-1.5 py-0.5 bg-blue-500 text-white flex items-center gap-0.5">
              <svg
                xmlns="http://www.w3.org/2000/svg"
                width="10"
                height="10"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M12 5v14" />
                <path d="m19 12-7 7-7-7" />
              </svg>
              {excessCount}
            </Badge>
          )}
        </div>
      </div>
      <div className="space-y-1.5 print:grid print:grid-cols-2 print:gap-x-2 print:space-y-0">
        {activeAssignments.map((a) => (
          <div key={a.id} className="flex items-center gap-2 text-xs">
            <Avatar
              firstName={a.staffFirstName}
              lastName={a.staffLastName}
              size="xs"
              role={a.staffRole}
              isAgency={a.staffEmploymentType === "agency"}
              className="print:hidden"
            />
            <div className="flex items-center gap-1 min-w-0 flex-1">
              <PersonName first={a.staffFirstName} last={a.staffLastName} />
              <span className="shrink-0 text-[10px] text-muted-foreground">
                {roleLabel(a.staffRole)}
              </span>
              {a.staffEmploymentType === "agency" && (
                <span className="hidden text-[10px] print:inline">Agency</span>
              )}
              {a.isChargeNurse && (
                <span className="hidden text-[10px] font-bold print:inline">
                  Charge
                </span>
              )}
              {a.isChargeNurse && (
                <span
                  title="Charge nurse"
                  aria-label="Charge nurse"
                  role="img"
                  className="shrink-0 print:hidden"
                >
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    width="12"
                    height="12"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="text-blue-500"
                    aria-hidden="true"
                  >
                    <path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" />
                  </svg>
                </span>
              )}
              {a.isOvertime && (
                <Badge
                  variant="destructive"
                  className="text-[8px] px-1 py-0 shrink-0 print:border-current print:bg-transparent print:text-black"
                >
                  OT
                </Badge>
              )}
            </div>
          </div>
        ))}
        {cancelledAssignments.map((a) => (
          <div
            key={a.id}
            className="flex items-center gap-1 text-xs opacity-60"
          >
            <span className="inline-block h-1.5 w-1.5 rounded-full bg-orange-400 print:hidden" />
            <span className="line-through">
              <PersonName first={a.staffFirstName} last={a.staffLastName} />
            </span>
            <Badge className="text-[9px] px-1 py-0 bg-orange-100 text-orange-700 border border-orange-300">
              {a.cancelledBy === "leave" ? "Leave" : "Taken off"}
            </Badge>
          </div>
        ))}
        {staffCount === 0 && cancelledAssignments.length === 0 && (
          <span className="text-xs text-muted-foreground italic">
            No staff assigned
          </span>
        )}
      </div>
      {shift.actualCensus !== null && (
        <div className="mt-1 text-[10px] text-muted-foreground">
          Census: {shift.actualCensus}
        </div>
      )}
      {overQualifiedText && (
        <div className="mt-1 text-[10px] text-muted-foreground">
          {overQualifiedText}
        </div>
      )}
      {isOverstaffed && (
        <div className="mt-1 print:hidden rounded bg-blue-50 px-1.5 py-0.5 text-[10px] text-blue-700 dark:bg-blue-950 dark:text-blue-300">
          {excessCount} excess — click for flex-home suggestions
        </div>
      )}
    </button>
  );
}
