"use client";

import { useMemo } from "react";
import { avatarColorClass } from "@/components/ui/avatar";
import { GRID_BORDER } from "@/components/schedule/grid-colors";
import { formatDay } from "@/lib/date/display";
import { hospitalToday } from "@/lib/date/hospital-time";
import {
  buildNurseGrid,
  type GridCell,
  type GridDay,
  type GridHours,
  type GridRow,
  type NurseGrid as Grid,
  type NurseGridInput,
  type NurseGridShift,
} from "@/lib/schedules/nurse-grid";
import type { NurseGridSource } from "@/lib/schedules/nurse-grid-source";
import { roleLabel } from "@/lib/staffing/labels";
import { cn } from "@/lib/utils";

interface NurseGridProps<S extends NurseGridShift> extends Pick<
  NurseGridInput<S>,
  | "startDate"
  | "endDate"
  | "shifts"
  | "contract"
  | "ruleBroken"
  | "fairnessFlags"
> {
  source: NurseGridSource;
  /** Hours off contract that are no cause for concern: one usual shift. */
  oneShift: number;
  onShiftClick: (shift: S) => void;
}

// Paper leaves backgrounds out unless told otherwise.
const ON_PAPER = "print:[print-color-adjust:exact]";
const WEEKEND = `bg-blue-50 dark:bg-blue-950/40 print:bg-slate-100 ${ON_PAPER}`;
const NIGHT = `bg-slate-200 dark:bg-slate-700 ${ON_PAPER}`;
const LINE = "border-b border-r border-border print:border-slate-300";
const BOX =
  "relative flex h-7 w-full items-center justify-center rounded-sm border-2 leading-none print:h-3.5 print:rounded-none print:border-0";
const PRESS =
  "cursor-pointer hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring";
// A row of blank boxes is as high as any other.
const ROW = "h-7 print:h-3.5";
/** The name stays in place while the days scroll under it. */
const NAME =
  "sticky left-0 z-10 bg-card px-2 text-left font-medium print:static print:px-1";

/** The marks that carry a state without its colour; the boxes say them in words. */
const MARK = "absolute text-[9px] leading-none print:text-[7px]";
const Star = ({ className }: { className?: string }) => (
  <span
    aria-hidden="true"
    className={cn("text-blue-700 dark:text-blue-300", className)}
  >
    ★
  </span>
);
const Alarm = ({ className }: { className?: string }) => (
  <span
    aria-hidden="true"
    className={cn("font-bold text-red-700 dark:text-red-400", className)}
  >
    !
  </span>
);
const Flag = ({ className }: { className?: string }) => (
  <span
    aria-hidden="true"
    className={cn("text-yellow-700 dark:text-yellow-400", className)}
  >
    ⚑
  </span>
);

/** Staff down the side, days across, as on the unit's wall. */
export function NurseGrid<S extends NurseGridShift>({
  source,
  startDate,
  endDate,
  shifts,
  contract,
  ruleBroken,
  fairnessFlags,
  oneShift,
  onShiftClick,
}: NurseGridProps<S>) {
  const grid = useMemo(
    () =>
      buildNurseGrid({
        startDate,
        endDate,
        shifts,
        contract,
        ruleBroken,
        fairnessFlags,
        ...source,
        today: hospitalToday(),
      }),
    [startDate, endDate, shifts, contract, ruleBroken, fairnessFlags, source],
  );

  return (
    <>
      <NurseGridLegend days={grid.days} />
      {/* One table per group: each has its own row of dates, so on paper the
          group's name and the dates are repeated on every page it runs over. */}
      <div
        className="relative overflow-x-auto rounded-lg border [--hours:7rem] [--name:7.5rem] sm:[--name:10.5rem] print:overflow-visible print:rounded-none print:border-0 print:[--hours:5.5rem] print:[--name:8.5rem]"
        style={{ "--days": grid.days.length } as React.CSSProperties}
      >
        {grid.groups.map((group, i) => (
          <GroupTable
            key={group.label}
            days={grid.days}
            heading={
              <>
                <span
                  aria-hidden="true"
                  className={cn(
                    "mr-1.5 inline-block h-2.5 w-2.5 rounded-full print:hidden",
                    avatarColorClass(group.rows[0].person.role, group.isAgency),
                  )}
                />
                {group.label}
              </>
            }
            caption={`${group.label}: shifts of each person by day`}
            lastColumn="Hours"
            // The first group starts under the heading of the page, whatever
            // its length; a later one moves to the next page rather than split.
            className={i > 0 ? "print:break-inside-avoid" : undefined}
          >
            {group.rows.map((row) => (
              <PersonRow
                key={row.person.id}
                row={row}
                days={grid.days}
                showRole={group.isAgency}
                oneShift={oneShift}
                onShiftClick={onShiftClick}
              />
            ))}
          </GroupTable>
        ))}
        <GroupTable
          days={grid.days}
          heading="Cover"
          caption="Cover: places filled of places needed, by day"
          className="print:break-inside-avoid"
        >
          {grid.cover.map((row) => (
            <CoverRow
              key={row.name}
              row={row}
              days={grid.days}
              onShiftClick={onShiftClick}
            />
          ))}
        </GroupTable>
      </div>
    </>
  );
}

function GroupTable({
  days,
  heading,
  caption,
  lastColumn,
  className,
  children,
}: {
  days: GridDay[];
  heading: React.ReactNode;
  caption: string;
  lastColumn?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <table
      className={cn(
        "w-full min-w-[calc(var(--name)+var(--hours)+var(--days)*1.75rem)] table-fixed border-separate border-spacing-0 text-xs print:mb-0.5 print:min-w-0 print:text-[9px]",
        className,
      )}
    >
      <caption className="sr-only">{caption}</caption>
      <colgroup>
        <col className="w-(--name)" />
        {days.map((d) => (
          <col key={d.date} />
        ))}
        <col className="w-(--hours)" />
      </colgroup>
      <thead>
        <tr>
          <th
            scope="col"
            className={cn(NAME, LINE, "bg-muted align-bottom font-semibold")}
          >
            {heading}
          </th>
          {days.map((d) => (
            <th
              key={d.date}
              scope="col"
              title={d.label}
              className={cn(
                LINE,
                "p-0 py-0.5 text-center align-bottom font-medium print:py-0",
                d.isWeekend ? WEEKEND : "bg-muted/50",
              )}
            >
              <span className="sr-only">{d.label}</span>
              <span aria-hidden="true" className="block leading-tight">
                {(d.month || d.holiday) && (
                  <span className="block text-[10px] leading-tight tracking-tighter whitespace-nowrap print:text-[7px]">
                    {d.month}
                    {d.holiday && <b> H</b>}
                  </span>
                )}
                <span className="block leading-tight text-muted-foreground">
                  {d.letter}
                </span>
                <span
                  className={cn(
                    "inline-block min-w-5 rounded-sm leading-tight print:min-w-0",
                    d.isToday &&
                      "bg-primary font-bold text-primary-foreground print:bg-transparent print:text-black print:underline",
                  )}
                >
                  {d.dayOfMonth}
                </span>
              </span>
            </th>
          ))}
          {lastColumn ? (
            <th
              scope="col"
              className={cn(
                "border-b bg-muted/50 px-2 text-right align-bottom font-medium print:px-1",
              )}
            >
              {lastColumn}
            </th>
          ) : (
            <td className="border-b bg-muted/50" />
          )}
        </tr>
      </thead>
      <tbody>{children}</tbody>
    </table>
  );
}

function PersonRow<S extends NurseGridShift>({
  row,
  days,
  showRole,
  oneShift,
  onShiftClick,
}: {
  row: GridRow<S>;
  days: GridDay[];
  showRole: boolean;
  oneShift: number;
  onShiftClick: (shift: S) => void;
}) {
  return (
    <tr className={ROW}>
      <th scope="row" title={row.name} className={cn(NAME, LINE)}>
        <span className="block truncate">
          {row.name}
          {showRole && (
            <span className="ml-1 text-[10px] font-normal text-muted-foreground print:text-[7px]">
              {roleLabel(row.person.role)}
            </span>
          )}
        </span>
      </th>
      {row.cells.map((cell, i) => (
        <td
          key={cell.date}
          className={cn(LINE, "p-0", days[i].isWeekend && WEEKEND)}
        >
          <PersonCell cell={cell} onShiftClick={onShiftClick} />
        </td>
      ))}
      <td className="border-b px-2 text-right whitespace-nowrap tabular-nums print:px-1">
        <Hours hours={row.hours} oneShift={oneShift} />
      </td>
    </tr>
  );
}

function PersonCell<S extends NurseGridShift>({
  cell,
  onShiftClick,
}: {
  cell: GridCell<S>;
  onShiftClick: (shift: S) => void;
}) {
  if (cell.work.length === 0)
    return cell.onLeave ? (
      <span
        title={cell.label}
        className={cn(BOX, "border-transparent text-muted-foreground")}
      >
        <span aria-hidden="true">L</span>
        <span className="sr-only">Approved leave</span>
      </span>
    ) : null;
  return cell.work.map((w) => (
    <button
      key={w.shift.id}
      type="button"
      onClick={() => onShiftClick(w.shift)}
      aria-label={cell.label}
      title={[cell.label, ...w.notes].join("\n")}
      className={cn(
        BOX,
        PRESS,
        "font-semibold",
        w.shift.shiftType === "night" ? NIGHT : "bg-card",
        w.state ? GRID_BORDER[w.state] : "border-transparent",
      )}
    >
      {w.letter}
      {w.charge && <Star className={cn(MARK, "top-0 right-0")} />}
      {w.state === "ruleBroken" && (
        <Alarm className={cn(MARK, "bottom-0 right-0.5 print:hidden")} />
      )}
      {w.state === "fairnessFlag" && (
        <Flag className={cn(MARK, "bottom-0 right-0 print:hidden")} />
      )}
    </button>
  ));
}

/** Quiet within one shift of the contract, as in "Hours against contract". */
function Hours({ hours, oneShift }: { hours: GridHours; oneShift: number }) {
  const off = Math.abs(Number(hours.mark?.replace("−", "-") ?? 0));
  return (
    <span title={hours.label}>
      <span className="sr-only">{hours.label}</span>
      <span aria-hidden="true">
        {hours.mark && (
          <span
            className={cn(
              "mr-1 text-[10px] print:text-[7px]",
              off > oneShift
                ? "font-semibold text-foreground"
                : "text-muted-foreground",
            )}
          >
            {hours.mark}
          </span>
        )}
        {hours.text}
      </span>
    </span>
  );
}

function CoverRow<S extends NurseGridShift>({
  row,
  days,
  onShiftClick,
}: {
  row: Grid<S>["cover"][number];
  days: GridDay[];
  onShiftClick: (shift: S) => void;
}) {
  return (
    <tr className={ROW}>
      <th scope="row" className={cn(NAME, LINE)}>
        {row.name}
      </th>
      {row.cells.map((c, i) => (
        <td
          key={days[i].date}
          className={cn(LINE, "p-0", days[i].isWeekend && WEEKEND)}
        >
          {c && (
            <button
              type="button"
              onClick={() => onShiftClick(c.shift)}
              aria-label={c.label}
              title={[c.label, ...c.notes].join("\n")}
              className={cn(
                BOX,
                PRESS,
                "bg-card text-[10px] tracking-tighter tabular-nums print:text-[8px]",
                GRID_BORDER[c.state],
                c.short && "font-bold text-red-700 dark:text-red-400",
              )}
            >
              {c.text}
              {(c.short || c.noCharge || c.state === "ruleBroken") && (
                <Alarm
                  className={cn(
                    MARK,
                    "top-0 right-0",
                    !c.short && !c.noCharge && "print:hidden",
                  )}
                />
              )}
              {c.extra > 0 && c.state === "extraStaff" && (
                <span
                  aria-hidden="true"
                  className={cn(MARK, "top-0 right-0 print:hidden")}
                >
                  +
                </span>
              )}
            </button>
          )}
        </td>
      ))}
      <td className="border-b" />
    </tr>
  );
}

/**
 * The key to the letters, marks and outlines. The paper hangs on a wall, so it
 * has the shifts and the gaps but no flags about people, as in "By day".
 */
function NurseGridLegend({ days }: { days: GridDay[] }) {
  const holidays = days.filter((d) => d.holiday);
  const key =
    "inline-flex h-4 min-w-4 items-center justify-center rounded-sm border px-0.5 text-[10px] font-semibold leading-none";
  const outline =
    "inline-block h-3 w-3 rounded-sm border-2 bg-card print:hidden";
  const item = "inline-flex items-center gap-1.5";
  return (
    <div className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground print:mb-1 print:gap-x-3 print:text-[9px] print:text-black">
      <span className={item}>
        <span className={cn(key, "bg-card")}>D</span> Day shift
      </span>
      <span className={item}>
        <span className={cn(key, NIGHT)}>N</span> Night shift
      </span>
      <span className={item}>
        <span className={key}>L</span> Approved leave
      </span>
      <span className={item}>
        <Star /> Charge nurse
      </span>
      <span className={cn(item, "print:hidden")}>
        <span className={cn(outline, GRID_BORDER.ruleBroken)} />
        <Alarm /> Rule broken
      </span>
      <span className={cn(item, "print:hidden")}>
        <span className={cn(outline, GRID_BORDER.fairnessFlag)} />
        <Flag /> Fairness flag
      </span>
      <span className={item}>
        <span className={cn(outline, GRID_BORDER.shortOrNoCharge)} />
        <Alarm /> Short or no charge nurse
      </span>
      <span className={cn(item, "print:hidden")}>
        <span className={cn(outline, GRID_BORDER.extraStaff)} />+ Extra staff
      </span>
      <span className={cn(item, "print:hidden")}>
        <span className={cn(outline, GRID_BORDER.fullyStaffed)} />
        Fully staffed
      </span>
      <span>−12 / +12: hours under or over contract</span>
      {holidays.length > 0 && (
        <span>
          <b>H</b> Holiday:{" "}
          {holidays.map((d) => `${formatDay(d.date)} ${d.holiday}`).join("; ")}
        </span>
      )}
    </div>
  );
}
