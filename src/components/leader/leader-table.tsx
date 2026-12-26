import type { ReactNode } from "react";
import { ESTIMATE_LINE, costFigure, missingRateNote } from "@/lib/cost/format";
import { leaderCostText } from "@/lib/leader/cost-text";
import type {
  LeaderFairness,
  LeaderFigures,
  LeaderSummary,
} from "@/lib/leader/leader-summary";
import type { CountTotals } from "@/lib/staffing/shift-counts";
import { WeekendShareNote } from "@/components/schedule/weekend-share-note";
import { countOf } from "@/lib/text/count";

const orNone = (n: number) => (n === 0 ? "none" : String(n));
const shiftsAndHours = (f: { shifts: number; hours: number }) =>
  f.shifts === 0 && f.hours === 0
    ? "none"
    : `${countOf(f.shifts, "shift")}, ${f.hours} h`;

/** At most three names, then how many more. */
const names = (list: string[]) =>
  list.length <= 3
    ? list.join(", ")
    : `${list.slice(0, 3).join(", ")} and ${list.length - 3} more`;

const whoIs = (list: string[]) =>
  list.length === 0 ? "none" : `${list.length}: ${names(list)}`;

type Row<T> = { label: string; sub?: boolean; cell: (value: T) => ReactNode };

const coverageRows: Row<CountTotals>[] = [
  { label: "Places needed", cell: (t) => t.needed },
  { label: "Places filled", cell: (t) => t.filled },
  { label: "Places open", cell: (t) => orNone(t.open) },
  {
    label: "Fill rate",
    cell: (t) => (t.needed === 0 ? "—" : `${t.fillRate}%`),
  },
  { label: "Shifts with no charge nurse", cell: (t) => orNone(t.noCharge) },
  { label: "Shifts missing a supervisor", cell: (t) => orNone(t.noSupervisor) },
  {
    label: "Shifts that need attention",
    cell: (t) =>
      t.needAttention === 0 ? "none" : `${t.needAttention} of ${t.shifts}`,
  },
];

const calloutRows: Row<LeaderFigures["callouts"]>[] = [
  { label: "Callouts", cell: (c) => orNone(c.total) },
  { label: "Filled by staff", sub: true, cell: (c) => orNone(c.byStaff) },
  { label: "Filled by agency", sub: true, cell: (c) => orNone(c.byAgency) },
  {
    label: "Closed without a replacement",
    sub: true,
    cell: (c) => orNone(c.notFilled),
  },
  { label: "Still open", sub: true, cell: (c) => orNone(c.stillOpen) },
  {
    label: "Withdrawn, not in the count",
    sub: true,
    cell: (c) => orNone(c.withdrawn),
  },
];

const costRows: Row<LeaderFigures>[] = [
  {
    label: "Staff, regular pay",
    cell: (f) => leaderCostText(f, "staffRegular"),
  },
  {
    label: "Staff, overtime extra",
    cell: (f) => leaderCostText(f, "staffOvertime"),
  },
  { label: "Agency", cell: (f) => leaderCostText(f, "agency") },
  { label: "Total", cell: (f) => leaderCostText(f, "total") },
];

const small = "text-xs text-muted-foreground print:text-[8px]";

/** Weekends and holidays in the words of the schedule page and the option cards. */
const fairnessRows: Row<LeaderFairness>[] = [
  {
    label: "Weekends worked per regular nurse",
    cell: (f) =>
      f.weekendShare ? (
        <WeekendShareNote
          share={f.weekendShare}
          names={f.names}
          where="now"
          className={small}
        />
      ) : (
        "—"
      ),
  },
  {
    label: "Regular nurses over the weekend limit",
    cell: (f) => (
      <>
        {whoIs(f.overLimit.names)}
        <span className={`block ${small}`}>
          Limit: {countOf(f.overLimit.limit, "weekend")}
        </span>
      </>
    ),
  },
  {
    label:
      "Regular nurses with more weekends in a row than allowed, earlier schedules counted",
    cell: (f) => (
      <>
        {whoIs(f.inARow.names)}
        <span className={`block ${small}`}>
          Allowed: {f.inARow.max} in a row
        </span>
        {f.history && <span className={`block ${small}`}>{f.history}</span>}
        {f.perDiemWeekends && (
          <span className={`block ${small}`}>{f.perDiemWeekends}</span>
        )}
      </>
    ),
  },
  {
    label: "Holidays worked per regular nurse",
    cell: (f) =>
      f.holidayShare ? (
        <WeekendShareNote
          share={null}
          holidays={f.holidayShare}
          names={f.names}
          where="now"
          className={small}
        />
      ) : f.holidaysHere ? (
        <span className={small}>
          Holidays worked per regular nurse in this schedule:{" "}
          {f.holidaysHere.fewest === f.holidaysHere.most
            ? f.holidaysHere.most
            : `${f.holidaysHere.fewest} to ${f.holidaysHere.most}`}
          .
        </span>
      ) : (
        "no holiday in this schedule"
      ),
  },
];

/** The rows of one section: a value per unit, then the hospital's. */
function Section<T>({
  title,
  rows,
  values,
}: {
  title: string;
  rows: Row<T>[];
  /** One per column; null shows a dash, undefined leaves the cell empty. */
  values: (T | null | undefined)[];
}) {
  return (
    <tbody>
      <tr>
        <th
          colSpan={values.length + 1}
          scope="colgroup"
          className="pt-4 pb-1 text-left text-sm font-semibold print:pt-1 print:pb-0 print:text-[10px]"
        >
          {title}
        </th>
      </tr>
      {rows.map((row) => (
        <tr key={row.label} className="border-t align-top">
          <th
            scope="row"
            className={`py-1.5 pr-4 text-left font-normal text-muted-foreground print:py-px ${row.sub ? "pl-4" : ""}`}
          >
            {row.label}
          </th>
          {values.map((v, i) => (
            <td key={i} className="py-1.5 pr-4 print:py-px">
              {v === undefined ? "" : v === null ? "—" : row.cell(v)}
            </td>
          ))}
        </tr>
      ))}
    </tbody>
  );
}

/** One column: a unit, or the hospital (no fairness of its own). */
interface Column {
  name: string;
  lines: ReactNode;
  figures: LeaderFigures | null;
  fairness: LeaderFairness | null | undefined;
}

function Sections({
  columns,
  holdsToday,
}: {
  columns: Column[];
  holdsToday: boolean;
}) {
  const figures = columns.map((c) => c.figures);
  const of = <T,>(pick: (f: LeaderFigures) => T) =>
    figures.map((f) => f && pick(f));
  return (
    <>
      <Section
        title="Coverage, whole period"
        rows={coverageRows}
        values={of((f) => f.coverage.period)}
      />
      {holdsToday && (
        <>
          <Section
            title="Coverage so far"
            rows={coverageRows}
            values={of((f) => f.coverage.split?.soFar ?? null)}
          />
          <Section
            title="Coverage still to come"
            rows={coverageRows}
            values={of((f) => f.coverage.split?.toCome ?? null)}
          />
        </>
      )}
      <Section
        title="Callouts"
        rows={calloutRows}
        values={of((f) => f.callouts)}
      />
      <Section
        title="Agency and overtime"
        rows={[
          { label: "Agency", cell: (f) => shiftsAndHours(f.agency) },
          { label: "Staff overtime", cell: (f) => shiftsAndHours(f.overtime) },
        ]}
        values={figures}
      />
      <Section title="Labor cost" rows={costRows} values={figures} />
      {columns.some((c) => c.fairness !== undefined) && (
        <Section
          title="Fairness"
          rows={fairnessRows}
          values={columns.map((c) => c.fairness)}
        />
      )}
    </>
  );
}

/**
 * The figures of the leader summary: a table with a column per unit and the
 * hospital's last. Where the page has less than 36rem (576 px) for it, so on every
 * screen under 640 px, each unit is a block of its own and the hospital's comes
 * last. Paper always gets the table.
 */
export function LeaderTable({ data }: { data: LeaderSummary }) {
  const { units, hospital, period } = data;
  const holdsToday = period?.holdsToday ?? false;
  const columns: Column[] = [
    ...units.map((u) => ({
      name: u.unit,
      lines: (
        <>
          <span className="block text-xs font-normal print:text-[9px]">
            {u.status}
          </span>
          {u.schedule && (
            <span className="block text-xs font-normal text-muted-foreground print:text-[8px]">
              {u.schedule.name}
              {u.otherDates && `, other dates: ${u.otherDates}`}
            </span>
          )}
        </>
      ),
      figures: u.figures,
      fairness: u.fairness,
    })),
    { name: "Hospital", lines: null, figures: hospital, fairness: undefined },
  ];
  const costShown = columns.some(
    (c) => c.figures && costFigure(c.figures.cost).kind === "amount",
  );
  const uncosted = hospital?.cost.uncosted;
  return (
    <div className="@container">
      <div className="hidden overflow-x-auto @xl:block print:block! print:overflow-visible">
        <table className="w-full text-sm print:text-[9px]">
          <thead>
            <tr className="align-top">
              <th className="w-56 print:w-40" />
              {columns.map((c) => (
                <th key={c.name} scope="col" className="pr-4 pb-2 text-left">
                  <span className="block text-base font-semibold print:text-xs">
                    {c.name}
                  </span>
                  {c.lines}
                </th>
              ))}
            </tr>
          </thead>
          <Sections columns={columns} holdsToday={holdsToday} />
        </table>
      </div>
      <div
        className="space-y-8 @xl:hidden print:hidden!"
        data-slot="leader-blocks"
      >
        {columns.map((c) => (
          <section key={c.name}>
            <h2 className="text-base font-semibold">{c.name}</h2>
            {c.lines}
            <table className="w-full text-sm">
              <Sections columns={[c]} holdsToday={holdsToday} />
            </table>
          </section>
        ))}
      </div>
      <div className="mt-4 space-y-1 text-xs text-muted-foreground print:mt-1 print:text-[8px]">
        <p>
          A shift needs attention when it has an open place, no charge nurse or
          no supervisor. On-call shifts are not counted. Overtime hours are the
          staff&apos;s hours beyond 40 in a Monday–Sunday week.
        </p>
        {costShown && <p>{ESTIMATE_LINE}</p>}
        {uncosted && uncosted.staffCount > 0 && (
          <p>{missingRateNote(uncosted.staffCount, uncosted.hours)}</p>
        )}
      </div>
    </div>
  );
}
