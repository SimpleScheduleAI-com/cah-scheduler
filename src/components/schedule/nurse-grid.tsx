"use client";

import { useMemo, useState } from "react";
import { createPortal } from "react-dom";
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
import { flagSentence } from "@/lib/schedules/flag-names";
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
const WEEKEND = `bg-blue-100 dark:bg-blue-900/50 print:bg-slate-100 ${ON_PAPER}`;
/** A weekend starts with a heavy line, so it does not rest on the shade alone. */
const SATURDAY = "border-l-2 border-l-slate-400 dark:border-l-slate-500";
const dayClass = (d: GridDay) =>
  cn(LINE, d.isWeekend && WEEKEND, d.isSaturday && SATURDAY);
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
const MARK = "absolute text-[11px] leading-none print:text-[7px]";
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
  <svg
    aria-hidden="true"
    viewBox="0 0 10 12"
    className={cn("h-3 w-2.5 text-yellow-700 dark:text-yellow-400", className)}
  >
    <path d="M1.5 0.5v11" stroke="currentColor" strokeWidth="1.5" />
    <path d="M2 1h7.5L7.5 4l2 3H2z" fill="currentColor" />
  </svg>
);
/** A short shift, in the grid and in the key alike. */
const SHORT = `font-bold text-red-700 dark:text-red-400 ${GRID_BORDER.ruleBroken}`;

/** What a box says when it is pointed at or reached by the keyboard. */
interface Tip {
  text: string;
  x: number;
  y: number;
  below: boolean;
}
/** The arrow keys' steps; Tab goes into the grid once and out again. */
const STEPS: Record<string, [number, number]> = {
  ArrowLeft: [0, -1],
  ArrowRight: [0, 1],
  ArrowUp: [-1, 0],
  ArrowDown: [1, 0],
};
const boxOf = (target: EventTarget) =>
  (target as Element).closest<HTMLElement>("[data-box]");

/** The box one step from `from`: the next in its row, or the nearest in the next row that has one. */
function boxBeside(
  grid: HTMLElement,
  from: HTMLElement,
  [down, right]: [number, number],
): HTMLElement | undefined {
  const column = (box: HTMLElement) =>
    (box.closest("td") as HTMLTableCellElement).cellIndex;
  if (right !== 0) {
    const row = [
      ...from.closest("tr")!.querySelectorAll<HTMLElement>("[data-box]"),
    ];
    return row[row.indexOf(from) + right];
  }
  const rows = [...grid.querySelectorAll("tr")].filter((tr) =>
    tr.querySelector("[data-box]"),
  );
  const next = rows[rows.indexOf(from.closest("tr")!) + down];
  const off = (box: HTMLElement) => Math.abs(column(box) - column(from));
  return [...(next?.querySelectorAll<HTMLElement>("[data-box]") ?? [])].sort(
    (a, b) => off(a) - off(b),
  )[0];
}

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

  const [tip, setTip] = useState<Tip | null>(null);
  // The one box Tab goes to; the arrow keys move it.
  const [stop, setStop] = useState<string | null>(null);
  const boxes = [
    ...grid.groups.flatMap((g) =>
      g.rows.flatMap((r) =>
        r.cells.flatMap((c) => c.work.map((w) => boxId(w.shift, r.person.id))),
      ),
    ),
    ...grid.cover.flatMap((r) =>
      r.cells.flatMap((c) => (c ? [boxId(c.shift)] : [])),
    ),
  ];
  const tabStop = stop && boxes.includes(stop) ? stop : boxes[0];

  const showTip = (target: EventTarget) => {
    const at = (target as Element).closest<HTMLElement>("[data-tip]");
    if (!at) return setTip(null);
    const r = at.getBoundingClientRect();
    const below = r.top < 160;
    setTip({
      text: at.dataset.tip!,
      x: Math.min(Math.max(r.left + r.width / 2, 150), innerWidth - 150),
      y: below ? r.bottom + 6 : r.top - 6,
      below,
    });
  };

  return (
    <>
      <NurseGridLegend days={grid.days} isEmpty={grid.isEmpty} />
      <p id="nurse-grid-keys" className="sr-only">
        Use the arrow keys to move between the shifts in the grid, and Enter to
        open one.
      </p>
      {/* One table per group: each has its own row of dates, so on paper the
          group's name and the dates are repeated on every page it runs over. */}
      <div
        role="group"
        aria-label="Schedule by nurse"
        aria-describedby="nurse-grid-keys"
        className="relative overflow-x-auto rounded-lg border [--hours:5.75rem] [--name:7.5rem] sm:[--name:13.5rem] print:overflow-visible print:rounded-none print:border-0 print:[--hours:3.5rem] print:[--name:10rem]"
        style={{ "--days": grid.days.length } as React.CSSProperties}
        onMouseOver={(e) => showTip(e.target)}
        onMouseLeave={() => setTip(null)}
        onScroll={() => setTip(null)}
        onFocus={(e) => {
          const box = boxOf(e.target);
          if (box) setStop(box.dataset.box!);
          showTip(e.target);
        }}
        onBlur={() => setTip(null)}
        onClick={() => setTip(null)}
        onKeyDown={(e) => {
          if (e.key === "Escape") setTip(null);
          const step = STEPS[e.key];
          const from = boxOf(e.target);
          if (!step || !from) return;
          e.preventDefault();
          boxBeside(e.currentTarget, from, step)?.focus();
        }}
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
            lastColumn={grid.isEmpty ? undefined : "Hours"}
            // The first group starts under the heading of the page, whatever
            // its length; a later one moves to the next page rather than split.
            className={i > 0 ? "print:break-inside-avoid" : undefined}
          >
            {group.rows.map((row) => (
              <PersonRow
                key={row.person.id}
                row={row}
                days={grid.days}
                oneShift={oneShift}
                tabStop={tabStop}
                onShiftClick={onShiftClick}
              />
            ))}
          </GroupTable>
        ))}
        {!grid.isEmpty && (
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
                tabStop={tabStop}
                onShiftClick={onShiftClick}
              />
            ))}
          </GroupTable>
        )}
      </div>
      <Gaps gaps={grid.gaps} onShiftClick={onShiftClick} />
      {tip &&
        createPortal(
          // The box's own name says the same to a screen reader.
          <div
            aria-hidden="true"
            className={cn(
              "pointer-events-none fixed z-50 max-w-72 -translate-x-1/2 rounded-md bg-foreground px-3 py-1.5 text-xs whitespace-pre-line text-background shadow-md print:hidden",
              !tip.below && "-translate-y-full",
            )}
            style={{ left: tip.x, top: tip.y }}
          >
            {tip.text}
          </div>,
          document.body,
        )}
    </>
  );
}

/** Which box: one person's on a shift, or the cover of the shift. */
const boxId = (shift: { id: string }, staffId = "cover") =>
  `${shift.id}|${staffId}`;

/** How many gaps are listed before "Show all". */
const GAPS_SHOWN = 8;

/** What is short, in words: the cover rows have room for a number only. */
function Gaps<S extends NurseGridShift>({
  gaps,
  onShiftClick,
}: {
  gaps: Grid<S>["gaps"];
  onShiftClick: (shift: S) => void;
}) {
  const [all, setAll] = useState(false);
  if (gaps.length === 0) return null;
  return (
    <div className="mt-3 text-sm print:hidden">
      <p className="font-medium text-red-700 dark:text-red-400">
        Still to fix, click a line to open the shift:
      </p>
      <ul className="mt-1 gap-x-6 sm:columns-2 xl:columns-3">
        {(all ? gaps : gaps.slice(0, GAPS_SHOWN)).map((g) => (
          <li key={g.shift.id}>
            <button
              type="button"
              onClick={() => onShiftClick(g.shift)}
              className="cursor-pointer text-left underline-offset-2 hover:underline"
            >
              {g.text}
            </button>
          </li>
        ))}
      </ul>
      {gaps.length > GAPS_SHOWN && (
        <button
          type="button"
          onClick={() => setAll(!all)}
          className="mt-1 cursor-pointer text-xs font-medium text-primary underline"
        >
          {all ? "Show fewer" : `Show all ${gaps.length}`}
        </button>
      )}
    </div>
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
              data-tip={d.label}
              className={cn(
                dayClass(d),
                "p-0 py-0.5 text-center align-bottom font-medium print:py-0",
                !d.isWeekend && "bg-muted/50",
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
                <span
                  className={cn(
                    "block leading-tight",
                    d.isWeekend ? "font-bold" : "text-muted-foreground",
                  )}
                >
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
  oneShift,
  tabStop,
  onShiftClick,
}: {
  row: GridRow<S>;
  days: GridDay[];
  oneShift: number;
  tabStop: string | undefined;
  onShiftClick: (shift: S) => void;
}) {
  return (
    <tr className={ROW}>
      <th
        scope="row"
        data-tip={[row.name, row.note].filter(Boolean).join(", ")}
        className={cn(NAME, LINE)}
      >
        <span className="block truncate">
          {row.name}
          {row.note && (
            <span className="ml-1.5 text-[10px] font-normal text-muted-foreground print:text-[7px]">
              {row.note}
            </span>
          )}
        </span>
      </th>
      {row.cells.map((cell, i) => (
        <td key={cell.date} className={cn(dayClass(days[i]), "p-0")}>
          <PersonCell
            cell={cell}
            staffId={row.person.id}
            tabStop={tabStop}
            onShiftClick={onShiftClick}
          />
        </td>
      ))}
      <td className="border-b px-2 text-right whitespace-nowrap tabular-nums print:px-1">
        {row.hours && <Hours hours={row.hours} oneShift={oneShift} />}
      </td>
    </tr>
  );
}

const spoken = (label: string, notes: string[]) =>
  [label, ...notes.map(flagSentence)].join(". ");
const shown = (label: string, notes: string[]) =>
  [label, ...notes.map(flagSentence)].join("\n");

function PersonCell<S extends NurseGridShift>({
  cell,
  staffId,
  tabStop,
  onShiftClick,
}: {
  cell: GridCell<S>;
  staffId: string;
  tabStop: string | undefined;
  onShiftClick: (shift: S) => void;
}) {
  if (cell.work.length === 0)
    return cell.onLeave ? (
      <span
        data-tip={cell.label}
        className={cn(BOX, "border-transparent text-muted-foreground")}
      >
        <span aria-hidden="true">L</span>
        <span className="sr-only">Approved leave</span>
      </span>
    ) : null;
  return cell.work.map((w) => (
    // The reason is in the name: a screen reader has no pointer.
    <button
      key={w.shift.id}
      type="button"
      onClick={() => onShiftClick(w.shift)}
      data-box={boxId(w.shift, staffId)}
      tabIndex={boxId(w.shift, staffId) === tabStop ? 0 : -1}
      aria-label={spoken(cell.label, w.notes)}
      data-tip={shown(cell.label, w.notes)}
      className={cn(
        BOX,
        PRESS,
        "font-semibold",
        w.shift.shiftType === "night" ? NIGHT : "bg-card",
        w.state ? GRID_BORDER[w.state] : "border-transparent",
      )}
    >
      {/* Left of the middle on screen, clear of the marks at the right. */}
      <span className="mr-1.5 print:mr-0">{w.letter}</span>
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

/**
 * "84 of 108 h", and under it "24 h under": quiet within one shift of the
 * contract, as in "Hours against contract". Paper hangs where everybody reads
 * it, so it has the hours worked alone.
 */
function Hours({ hours, oneShift }: { hours: GridHours; oneShift: number }) {
  return (
    <>
      <span className="sr-only">{hours.label}</span>
      <span aria-hidden="true" className="block leading-none print:hidden">
        {hours.total}
        {hours.off && (
          <span
            className={cn(
              "block text-[10px] leading-tight",
              hours.offBy > oneShift
                ? "font-semibold text-foreground"
                : "text-muted-foreground",
            )}
          >
            {hours.off}
          </span>
        )}
      </span>
      <span aria-hidden="true" className="hidden print:inline">
        {hours.worked} h
      </span>
    </>
  );
}

function CoverRow<S extends NurseGridShift>({
  row,
  days,
  tabStop,
  onShiftClick,
}: {
  row: Grid<S>["cover"][number];
  days: GridDay[];
  tabStop: string | undefined;
  onShiftClick: (shift: S) => void;
}) {
  return (
    <tr className={ROW}>
      <th scope="row" className={cn(NAME, LINE)}>
        {row.name}
      </th>
      {row.cells.map((c, i) => (
        <td key={days[i].date} className={cn(dayClass(days[i]), "p-0")}>
          {c && (
            <button
              type="button"
              onClick={() => onShiftClick(c.shift)}
              data-box={boxId(c.shift)}
              tabIndex={boxId(c.shift) === tabStop ? 0 : -1}
              aria-label={spoken(c.label, c.notes)}
              data-tip={shown(c.label, c.notes)}
              className={cn(
                BOX,
                PRESS,
                "bg-card text-[10px] tracking-tighter tabular-nums print:text-[8px]",
                c.short || c.noCharge ? SHORT : GRID_BORDER[c.state],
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
function NurseGridLegend({
  days,
  isEmpty,
}: {
  days: GridDay[];
  isEmpty: boolean;
}) {
  const holidays = days.filter((d) => d.holiday);
  const sample =
    "relative inline-flex h-5 min-w-6 items-center justify-center rounded-sm border-2 border-border bg-card px-1 text-[10px] font-semibold leading-none text-foreground print:h-4 print:border";
  const item = "inline-flex items-center gap-1";
  return (
    <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground print:mb-1 print:text-[9px] print:text-black">
      {!isEmpty && (
        <>
          <span className={item}>
            <span className={sample}>D</span> Day
          </span>
          <span className={item}>
            <span className={cn(sample, NIGHT)}>N</span> Night
          </span>
        </>
      )}
      <span className={item}>
        <span className={sample}>L</span> Approved leave
      </span>
      {!isEmpty && (
        <>
          <span className={item}>
            <Star /> Charge nurse
          </span>
          <span className={cn(item, "print:hidden")}>
            <span className={cn(sample, GRID_BORDER.ruleBroken)}>
              D
              <Alarm className={cn(MARK, "right-0 bottom-0")} />
            </span>
            Rule broken
          </span>
          <span className={cn(item, "print:hidden")}>
            <span className={cn(sample, GRID_BORDER.fairnessFlag)}>
              D
              <Flag className="absolute right-0 bottom-0 h-2 w-1.5" />
            </span>
            Fairness flag
          </span>
          <span className={item}>
            <span className={cn(sample, "pr-2", SHORT)}>
              4/5
              <Alarm className={cn(MARK, "top-0 right-0")} />
            </span>
            Short, or no charge nurse
          </span>
          <span className={cn(item, "print:hidden")}>
            <span className={cn(sample, GRID_BORDER.fullyStaffed)}>5/5</span>
            Full
          </span>
          <span className={cn(item, "print:hidden")}>
            <span className={cn(sample, "pr-2", GRID_BORDER.extraStaff)}>
              5/5
              <span className={cn(MARK, "top-0 right-0")}>+</span>
            </span>
            Extra staff
          </span>
        </>
      )}
      {holidays.length > 0 && (
        <span>
          <b>H</b> Holiday:{" "}
          {holidays.map((d) => `${formatDay(d.date)} ${d.holiday}`).join("; ")}
        </span>
      )}
    </div>
  );
}
