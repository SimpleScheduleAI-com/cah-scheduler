"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  ESTIMATE_LINE,
  costFigure,
  formatDollars,
  missingRateNote,
} from "@/lib/cost/format";
import { fetchJson } from "@/lib/fetch-json";
import type {
  Ends,
  LeaderFairness,
  LeaderFigures,
  LeaderSummary,
} from "@/lib/leader/leader-summary";
import type { CountTotals } from "@/lib/staffing/shift-counts";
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

function EndsText({ ends, one }: { ends: Ends; one: string }) {
  if (ends.most.count === 0) return <>none</>;
  if (ends.fewest.count === ends.most.count)
    return <>Everyone: {countOf(ends.most.count, one)}</>;
  return (
    <>
      {ends.fewest.count} to {countOf(ends.most.count, one)}
      <span className="block text-xs text-muted-foreground">
        Fewest: {names(ends.fewest.names)}
      </span>
      <span className="block text-xs text-muted-foreground">
        Most: {names(ends.most.names)}
      </span>
    </>
  );
}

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
];

function costCell(
  f: LeaderFigures,
  part: "staffRegular" | "staffOvertime" | "agency" | "total",
): ReactNode {
  const { kind } = costFigure(f.cost);
  if (kind === "add-rates") return part === "total" ? "Pay rates not set" : "—";
  if (kind === "dash") return "—";
  return f.cost[part] === 0 ? "none" : formatDollars(f.cost[part]);
}
const costRows: Row<LeaderFigures>[] = [
  { label: "Staff, regular pay", cell: (f) => costCell(f, "staffRegular") },
  {
    label: "Staff, overtime extra",
    cell: (f) => costCell(f, "staffOvertime"),
  },
  { label: "Agency", cell: (f) => costCell(f, "agency") },
  { label: "Total", cell: (f) => costCell(f, "total") },
];

const fairnessRows: Row<LeaderFairness>[] = [
  {
    label: "Weekends worked per regular nurse",
    cell: (f) =>
      f.weekends ? <EndsText ends={f.weekends} one="weekend" /> : "—",
  },
  {
    label: "Over the weekend limit",
    cell: (f) => (
      <>
        {whoIs(f.overLimit.names)}
        <span className="block text-xs text-muted-foreground">
          Limit: {countOf(f.overLimit.limit, "weekend")}
        </span>
      </>
    ),
  },
  {
    label: "More weekends in a row than allowed",
    cell: (f) => (
      <>
        {whoIs(f.inARow.names)}
        <span className="block text-xs text-muted-foreground">
          Allowed: {f.inARow.max} in a row
        </span>
      </>
    ),
  },
  {
    label: "Holidays worked per regular nurse",
    cell: (f) =>
      f.holidays ? (
        <EndsText ends={f.holidays} one="holiday" />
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
          className="pt-4 pb-1 text-left text-sm font-semibold print:pt-1.5"
        >
          {title}
        </th>
      </tr>
      {rows.map((row) => (
        <tr key={row.label} className="border-t align-top">
          <th
            scope="row"
            className={`py-1.5 pr-4 text-left font-normal text-muted-foreground print:py-0.5 ${row.sub ? "pl-4" : ""}`}
          >
            {row.label}
          </th>
          {values.map((v, i) => (
            <td key={i} className="py-1.5 pr-4 print:py-0.5">
              {v === undefined ? "" : v === null ? "—" : row.cell(v)}
            </td>
          ))}
        </tr>
      ))}
    </tbody>
  );
}

function Summary({ data }: { data: LeaderSummary }) {
  const { units, hospital, period } = data;
  const figures = [...units.map((u) => u.figures), hospital];
  const of = <T,>(pick: (f: LeaderFigures) => T) =>
    figures.map((f) => f && pick(f));
  const costShown = figures.some(
    (f) => f && costFigure(f.cost).kind === "amount",
  );
  const uncosted = hospital?.cost.uncosted;
  return (
    <>
      <div className="overflow-x-auto print:overflow-visible">
        <table className="w-full min-w-[36rem] text-sm print:min-w-0 print:text-[10px]">
          <thead>
            <tr className="align-top">
              <th className="w-56 print:w-40" />
              {units.map((u) => (
                <th key={u.unit} scope="col" className="pr-4 pb-2 text-left">
                  <span className="block text-base font-semibold print:text-xs">
                    {u.unit}
                  </span>
                  <span className="block text-xs font-normal">{u.status}</span>
                  {u.schedule && (
                    <span className="block text-xs font-normal text-muted-foreground">
                      {u.schedule.name}
                      {u.otherDates && `, other dates: ${u.otherDates}`}
                    </span>
                  )}
                </th>
              ))}
              <th scope="col" className="pb-2 text-left">
                <span className="block text-base font-semibold print:text-xs">
                  Hospital
                </span>
              </th>
            </tr>
          </thead>
          <Section
            title="Coverage, whole period"
            rows={coverageRows}
            values={of((f) => f.coverage.period)}
          />
          {period?.holdsToday && (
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
              {
                label: "Staff overtime",
                cell: (f) => shiftsAndHours(f.overtime),
              },
            ]}
            values={figures}
          />
          <Section title="Labor cost" rows={costRows} values={figures} />
          <Section
            title="Fairness"
            rows={fairnessRows}
            values={[...units.map((u) => u.fairness), undefined]}
          />
        </table>
      </div>
      <div className="mt-4 space-y-1 text-xs text-muted-foreground print:mt-1 print:text-[9px]">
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
    </>
  );
}

export default function LeaderPage() {
  const [data, setData] = useState<LeaderSummary | null>(null);
  const [period, setPeriod] = useState("");
  const [error, setError] = useState<string | null>(null);
  // Only the answer to the latest choice is shown.
  const latest = useRef(0);

  const read = useCallback(async () => {
    const mine = ++latest.current;
    setError(null);
    try {
      const fresh = await fetchJson<LeaderSummary>(
        `/api/leader${period ? `?period=${encodeURIComponent(period)}` : ""}`,
      );
      if (mine === latest.current) setData(fresh);
    } catch {
      if (mine === latest.current)
        setError(
          "Couldn't load the summary. The server may be restarting. Try again in a moment.",
        );
    }
  }, [period]);
  useEffect(() => {
    void read();
  }, [read]);

  return (
    <div data-print-page>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold print:text-base">Leader summary</h1>
          <p className="mt-1 text-sm text-muted-foreground print:mt-0 print:text-xs">
            {data?.period
              ? `${data.period.label}. As of ${data.asOf}.`
              : "One schedule period, every unit side by side."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 print:hidden">
          {data && data.periods.length > 0 && (
            <label className="flex items-center gap-2 text-sm">
              Period
              <select
                className="h-9 max-w-full rounded-md border border-input bg-card px-2 text-sm"
                value={period || (data.period?.key ?? "")}
                onChange={(e) => setPeriod(e.target.value)}
              >
                {data.periods.map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <Button
            size="sm"
            variant="outline"
            disabled={!data?.period}
            onClick={() => window.print()}
          >
            Print
          </Button>
        </div>
      </div>

      <div className="mt-4 rounded-lg border bg-card p-4 print:mt-1 print:border-0 print:p-0">
        {error ? (
          <div className="flex flex-col items-start gap-3">
            <p className="text-sm text-destructive">{error}</p>
            <Button variant="outline" size="sm" onClick={read}>
              Try again
            </Button>
          </div>
        ) : !data ? (
          <Skeleton className="h-96 w-full" />
        ) : !data.period ? (
          <p className="text-sm">
            There is no schedule yet. The summary appears here once a schedule
            period has been created.
          </p>
        ) : (
          <Summary data={data} />
        )}
      </div>
    </div>
  );
}
