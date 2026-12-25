"use client";

import { formatDateRange } from "@/lib/date/display";
import { useEffect, useState } from "react";
import { format, parseISO } from "date-fns";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";
import { LineChart } from "@/components/ui/line-chart";
import { BarChart } from "@/components/ui/bar-chart";
import { Skeleton } from "@/components/ui/skeleton";
import type { LaborCostWeek } from "@/lib/cost/labor-cost";
import {
  ESTIMATE_LINE,
  formatDollars,
  missingRateNote,
  overtimePremiumLine,
} from "@/lib/cost/format";
import { weekBars } from "@/lib/cost/week-bars";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  TrendingUp,
  Clock,
  PhoneOff,
  Calendar,
  Star,
  DollarSign,
  Users,
  AlertTriangle,
} from "lucide-react";
import { weekendBarsLegend } from "@/lib/scenarios/weekend-bars";
import { RULES_AND_GAPS } from "@/lib/schedules/publish-wording";

interface Schedule {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  status: string;
}

interface AnalyticsData {
  scheduleId: string;
  scheduleName: string;
  scheduleStartDate: string;
  scheduleEndDate: string;
  fillRateTrend: { label: string; value: number }[];
  overtimeByStaff: { label: string; value: number; color: string }[];
  /** "Staff: 1 shift, 8 h", as on the leader summary; null without overtime. */
  overtimeLine?: string | null;
  calloutTrend: { label: string; value: number }[];
  weekendDistribution: { label: string; value: number; color: string }[];
  /** The unit's, for this schedule's length; null without a schedule. */
  weekendLimit: number | null;
  /** Null without an earlier schedule on record. */
  weekendsOverSixMonths:
    | {
        name: string;
        here: number;
        sixMonths: number;
        fairNumber: number;
      }[]
    | null;
  /** Null until an earlier schedule had a holiday. */
  holidaysOverTwelveMonths:
    | {
        name: string;
        here: number;
        twelveMonths: number;
        fairNumber: number;
      }[]
    | null;
  costAnalysis: {
    total: number;
    straightTime: number;
    overtimePremium: number;
    perDiem: number;
    agency: number;
    overtimeHours: number;
    byRole: { RN: number; LPN: number; CNA: number };
    byWeek: LaborCostWeek[];
    uncosted: { staffCount: number; hours: number };
  };
  staffWorkload: { label: string; value: number; color: string }[];
  complianceMetrics: {
    hardViolations: number;
    softViolations: number;
    overtimeInstances: number;
    unfilledShifts: number;
  };
}

function fmtPeriod(startDate: string, endDate: string) {
  return formatDateRange(startDate, endDate);
}

const EMPTY_COST: AnalyticsData["costAnalysis"] = {
  total: 0,
  straightTime: 0,
  overtimePremium: 0,
  perDiem: 0,
  agency: 0,
  overtimeHours: 0,
  byRole: { RN: 0, LPN: 0, CNA: 0 },
  byWeek: [],
  uncosted: { staffCount: 0, hours: 0 },
};

const NO_RATES_TEXT = "Add hourly rates on the Staff page to see labor cost.";
const NO_COSTED_TEXT = "No costed shifts yet.";

/** Segment colours of the weekly cost bars (regular staff, per-diem, agency). */
const BAR_COLORS = {
  regular: "#3B82F6",
  perDiem: "#f59e0b",
  agency: "#8b5cf6",
} as const;

export default function AnalyticsPage() {
  const [data, setData] = useState<AnalyticsData | null>(null);
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [selectedScheduleId, setSelectedScheduleId] = useState<string>("");
  const [loading, setLoading] = useState(true);

  // Fetch schedules list once on mount
  useEffect(() => {
    fetch("/api/schedules")
      .then((r) => r.json())
      .then((list: Schedule[]) => setSchedules(list))
      .catch(() => {});
  }, []);

  // Fetch analytics whenever selected schedule changes (empty string = default = most recent)
  useEffect(() => {
    setLoading(true);
    const url = selectedScheduleId
      ? `/api/analytics?scheduleId=${selectedScheduleId}`
      : "/api/analytics";
    fetch(url)
      .then((r) => r.json())
      .then((d: AnalyticsData) => {
        setData(d);
        // Initialise selector to the schedule the API resolved
        if (!selectedScheduleId && d.scheduleId) {
          setSelectedScheduleId(d.scheduleId);
        }
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [selectedScheduleId]);

  if (loading) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-3xl font-bold">Analytics & Insights</h1>
          <p className="text-muted-foreground mt-2">
            Comprehensive scheduling metrics and trends
          </p>
        </div>
        <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <Card key={i}>
              <CardHeader>
                <Skeleton className="h-6 w-32" />
              </CardHeader>
              <CardContent>
                <Skeleton className="h-64 w-full" />
              </CardContent>
            </Card>
          ))}
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="flex items-center justify-center h-96">
        <p className="text-muted-foreground">No analytics data available</p>
      </div>
    );
  }

  const avgFillRate =
    data.fillRateTrend.length > 0
      ? // Rounded down: 100 only when every week is full.
        Math.floor(
          data.fillRateTrend.reduce((sum, d) => sum + d.value, 0) /
            data.fillRateTrend.length,
        )
      : 0;

  const periodLabel =
    data.scheduleStartDate && data.scheduleEndDate
      ? fmtPeriod(data.scheduleStartDate, data.scheduleEndDate)
      : "Current period";

  // A response without the cost (or with part of it) reads like an empty schedule.
  const cost = { ...EMPTY_COST, ...data.costAnalysis };
  // Nothing costed: either no staff on the schedule has a rate, or the schedule is empty.
  const nothingCosted = cost.total === 0;
  const noRates = nothingCosted && cost.uncosted.hours > 0;
  const bars = weekBars(cost.byWeek);

  // Somebody works here, and nobody more than 40 hours in a week.
  const noOvertime =
    data.overtimeByStaff.length === 0 && data.staffWorkload.length > 0;

  return (
    <div className="space-y-6 pb-8">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold bg-linear-to-r from-primary to-blue-600 bg-clip-text text-transparent print:bg-none print:text-foreground">
            Analytics & Insights
          </h1>
          <p className="text-muted-foreground mt-1">
            Comprehensive scheduling metrics, trends, and compliance data
          </p>
        </div>
        {schedules.length > 0 && (
          <div className="flex items-center gap-2">
            <span className="text-sm text-muted-foreground whitespace-nowrap">
              Schedule:
            </span>
            <Select
              value={selectedScheduleId}
              onValueChange={setSelectedScheduleId}
            >
              <SelectTrigger className="w-64">
                <SelectValue placeholder="Select schedule" />
              </SelectTrigger>
              <SelectContent>
                {[...schedules].reverse().map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    <span className="flex items-center gap-2">
                      <span>{s.name}</span>
                      <span className="text-xs text-muted-foreground">
                        {formatDateRange(s.startDate, s.endDate)}
                      </span>
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
      </div>

      {/* Key Metrics Cards */}
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium">Avg Fill Rate</CardTitle>
            <TrendingUp className="h-4 w-4 text-blue-600" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{avgFillRate}%</div>
            <p className="text-xs text-muted-foreground mt-1">{periodLabel}</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium">
              {RULES_AND_GAPS}
            </CardTitle>
            <AlertTriangle className="h-4 w-4 text-red-600" />
          </CardHeader>
          <CardContent>
            <div
              className={`text-2xl font-bold ${
                data.complianceMetrics.hardViolations > 0
                  ? "text-red-600"
                  : "text-green-600"
              }`}
            >
              {data.complianceMetrics.hardViolations}
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              {data.complianceMetrics.softViolations > 0
                ? `+ ${data.complianceMetrics.softViolations} fairness flag${
                    data.complianceMetrics.softViolations === 1 ? "" : "s"
                  }`
                : "No fairness flags"}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium">
              Unfilled Shifts
            </CardTitle>
            <Calendar className="h-4 w-4 text-red-600" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">
              {data.complianceMetrics.unfilledShifts}
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              Require coverage
            </p>
          </CardContent>
        </Card>

        {/* Labor Cost */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium">
              Total Labor Cost
            </CardTitle>
            <DollarSign className="h-4 w-4 text-green-600" />
          </CardHeader>
          <CardContent>
            {nothingCosted ? (
              <p className="text-sm text-muted-foreground">
                {noRates ? NO_RATES_TEXT : NO_COSTED_TEXT}
              </p>
            ) : (
              <>
                <div className="text-2xl font-bold">
                  {formatDollars(cost.total)}
                </div>
                {overtimePremiumLine(
                  cost.overtimePremium,
                  cost.uncosted.hours,
                ) && (
                  <p className="text-xs text-muted-foreground mt-1">
                    {overtimePremiumLine(
                      cost.overtimePremium,
                      cost.uncosted.hours,
                    )}
                  </p>
                )}
              </>
            )}
            {cost.uncosted.staffCount > 0 && !noRates && (
              <p className="text-xs font-medium text-amber-700 dark:text-amber-400 mt-1">
                {missingRateNote(cost.uncosted.staffCount, cost.uncosted.hours)}
              </p>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Charts Grid */}
      <div className="grid gap-6 md:grid-cols-2">
        {/* Fill Rate Trend */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <TrendingUp className="h-5 w-5 text-blue-600" />
              Fill Rate Trend
            </CardTitle>
            <CardDescription>Weekly fill rate — {periodLabel}</CardDescription>
          </CardHeader>
          <CardContent>
            {data.fillRateTrend.length > 0 ? (
              <LineChart
                data={data.fillRateTrend}
                width={500}
                height={250}
                color="#3B82F6"
                showDots={true}
                fillArea={true}
                yAxisLabel="Fill Rate (%)"
              />
            ) : (
              <div className="h-64 flex items-center justify-center text-muted-foreground">
                No trend data available
              </div>
            )}
          </CardContent>
        </Card>

        {/* Overtime by Staff */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Clock className="h-5 w-5 text-amber-600" />
              Overtime Hours by Staff
            </CardTitle>
            <CardDescription>
              Hours over 40 in a week — {periodLabel}
              {data.overtimeLine && ` — ${data.overtimeLine}`}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {noOvertime ? (
              <div className="h-64 flex flex-col items-center justify-center gap-3 text-center">
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-green-100">
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    width="20"
                    height="20"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="text-green-600"
                  >
                    <path d="M20 6 9 17l-5-5" />
                  </svg>
                </div>
                <p className="font-medium text-green-700">
                  No overtime this period
                </p>
                <p className="text-sm text-muted-foreground">
                  Nobody works more than 40 hours in a week
                </p>
              </div>
            ) : data.overtimeByStaff.length > 0 ? (
              <BarChart
                data={data.overtimeByStaff}
                width={500}
                height={250}
                yAxisLabel="Hours"
              />
            ) : (
              <div className="h-64 flex items-center justify-center text-muted-foreground">
                No overtime data available
              </div>
            )}
          </CardContent>
        </Card>

        {/* Callout Trend */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <PhoneOff className="h-5 w-5 text-red-600" />
              Callout Frequency
            </CardTitle>
            <CardDescription>Weekly callouts — {periodLabel}</CardDescription>
          </CardHeader>
          <CardContent>
            {data.calloutTrend.length > 0 ? (
              <LineChart
                data={data.calloutTrend}
                width={500}
                height={250}
                color="#ef4444"
                showDots={true}
                fillArea={true}
                yAxisLabel="Callouts"
              />
            ) : (
              <div className="h-64 flex items-center justify-center text-muted-foreground">
                No callout data available
              </div>
            )}
          </CardContent>
        </Card>

        {/* Weekend Distribution */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Calendar className="h-5 w-5 text-primary" />
              Weekend Distribution
            </CardTitle>
            <CardDescription>
              Weekends worked per nurse (Saturday + Sunday count as one) —{" "}
              {periodLabel}.
              {data.weekendLimit !== null &&
                ` ${weekendBarsLegend(data.weekendLimit)}`}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {data.weekendDistribution.length > 0 ? (
              <BarChart
                data={data.weekendDistribution}
                width={500}
                height={250}
                yAxisLabel="Weekends"
              />
            ) : (
              <div className="h-64 flex items-center justify-center text-muted-foreground">
                No weekend data available
              </div>
            )}
          </CardContent>
        </Card>

        {/* Weekends Over Six Months */}
        {data.weekendsOverSixMonths && (
          <Card className="md:col-span-2">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Calendar className="h-5 w-5 text-primary" />
                Weekends Over Six Months
              </CardTitle>
              <CardDescription>
                Regular nurses who share the weekends of this unit, earlier
                schedules and this one together. The fair number follows each
                nurse&apos;s hours and the weekends they were here: approved
                leave and the time before the hire date are not held against
                them.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-xs text-muted-foreground">
                      <th className="py-2 pr-3 font-medium">Nurse</th>
                      <th className="px-3 py-2 text-right font-medium">
                        This schedule
                      </th>
                      <th className="px-3 py-2 text-right font-medium">
                        Six months
                      </th>
                      <th className="px-3 py-2 text-right font-medium">
                        Fair number
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.weekendsOverSixMonths.map((n, i) => (
                      <tr key={i} className="border-b last:border-0">
                        <td className="py-2 pr-3">{n.name}</td>
                        <td className="px-3 py-2 text-right">{n.here}</td>
                        <td className="px-3 py-2 text-right">{n.sixMonths}</td>
                        <td className="px-3 py-2 text-right">{n.fairNumber}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        )}

        {/* Labor Cost Breakdown */}
        <Card className="md:col-span-2">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <DollarSign className="h-5 w-5 text-green-600" />
              Labor Cost Breakdown
            </CardTitle>
            <CardDescription>
              Estimated cost by week — {periodLabel}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {nothingCosted ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                {noRates ? NO_RATES_TEXT : NO_COSTED_TEXT}
              </p>
            ) : (
              <div className="space-y-3">
                <div className="overflow-x-auto">
                  <table
                    className="w-full text-sm"
                    data-testid="labor-cost-table"
                  >
                    <thead>
                      <tr className="border-b text-left text-xs text-muted-foreground">
                        <th className="py-2 pr-3 font-medium">Week</th>
                        <th className="px-3 py-2 text-right font-medium">
                          Straight time
                        </th>
                        <th className="px-3 py-2 text-right font-medium">
                          Overtime premium
                        </th>
                        <th className="px-3 py-2 text-right font-medium">
                          Per-diem (part of total)
                        </th>
                        <th className="px-3 py-2 text-right font-medium">
                          Agency (part of total)
                        </th>
                        <th className="px-3 py-2 text-right font-medium">
                          Total
                        </th>
                        <th className="min-w-32 py-2 pl-3 font-medium">
                          Share of largest week
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {cost.byWeek.map((w, i) => {
                        const bar = bars[i];
                        return (
                          <tr key={w.weekStart} className="border-b">
                            <td className="py-2 pr-3 whitespace-nowrap">
                              {format(parseISO(w.weekStart), "'Week of' MMM d")}
                            </td>
                            <td className="px-3 py-2 text-right">
                              {formatDollars(w.straightTime)}
                            </td>
                            <td className="px-3 py-2 text-right">
                              {formatDollars(w.overtimePremium)}
                            </td>
                            <td className="px-3 py-2 text-right">
                              {formatDollars(w.perDiem)}
                            </td>
                            <td className="px-3 py-2 text-right">
                              {formatDollars(w.agency)}
                            </td>
                            <td className="px-3 py-2 text-right font-medium">
                              {formatDollars(w.total)}
                            </td>
                            <td className="py-2 pl-3">
                              <div
                                className="flex h-3 w-full overflow-hidden rounded-sm bg-muted"
                                role="img"
                                aria-label={`${format(parseISO(w.weekStart), "'Week of' MMM d")}: ${formatDollars(w.total)}`}
                              >
                                <div
                                  className="h-full"
                                  style={{
                                    width: `${bar.regular}%`,
                                    backgroundColor: BAR_COLORS.regular,
                                  }}
                                />
                                <div
                                  className="h-full"
                                  style={{
                                    width: `${bar.perDiem}%`,
                                    backgroundColor: BAR_COLORS.perDiem,
                                  }}
                                />
                                <div
                                  className="h-full"
                                  style={{
                                    width: `${bar.agency}%`,
                                    backgroundColor: BAR_COLORS.agency,
                                  }}
                                />
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                    <tfoot>
                      <tr className="font-semibold">
                        <td className="py-2 pr-3">Total</td>
                        <td className="px-3 py-2 text-right">
                          {formatDollars(cost.straightTime)}
                        </td>
                        <td className="px-3 py-2 text-right">
                          {formatDollars(cost.overtimePremium)}
                        </td>
                        <td className="px-3 py-2 text-right">
                          {formatDollars(cost.perDiem)}
                        </td>
                        <td className="px-3 py-2 text-right">
                          {formatDollars(cost.agency)}
                        </td>
                        <td className="px-3 py-2 text-right">
                          {formatDollars(cost.total)}
                        </td>
                        <td className="py-2 pl-3" />
                      </tr>
                    </tfoot>
                  </table>
                </div>
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                  {(
                    [
                      ["Regular staff", BAR_COLORS.regular],
                      ["Per-diem", BAR_COLORS.perDiem],
                      ["Agency", BAR_COLORS.agency],
                    ] as const
                  ).map(([label, color]) => (
                    <span key={label} className="flex items-center gap-1.5">
                      <span
                        className="inline-block h-2.5 w-2.5 rounded-sm"
                        style={{ backgroundColor: color }}
                      />
                      {label}
                    </span>
                  ))}
                </div>
                <p className="text-xs text-muted-foreground">
                  Per-diem and agency amounts include their own overtime
                  premium.
                </p>
                <p className="text-xs text-muted-foreground">{ESTIMATE_LINE}</p>
                {cost.uncosted.staffCount > 0 && (
                  <p className="text-xs font-medium text-amber-700 dark:text-amber-400">
                    {missingRateNote(
                      cost.uncosted.staffCount,
                      cost.uncosted.hours,
                    )}
                  </p>
                )}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Holidays Over Twelve Months */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Star className="h-5 w-5 text-yellow-600" />
              Holidays Over Twelve Months
            </CardTitle>
            <CardDescription>
              Regular nurses who share the holidays of this unit, in the twelve
              months that end with this schedule. Christmas Eve and Christmas
              Day count as one. A holiday on approved leave or before the hire
              date is not held against a nurse.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {data.holidaysOverTwelveMonths ? (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-xs text-muted-foreground">
                      <th className="py-2 pr-3 font-medium">Nurse</th>
                      <th className="px-3 py-2 text-right font-medium">
                        This schedule
                      </th>
                      <th className="px-3 py-2 text-right font-medium">
                        Twelve months
                      </th>
                      <th className="px-3 py-2 text-right font-medium">
                        Fair number
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.holidaysOverTwelveMonths.map((n, i) => (
                      <tr key={i} className="border-b last:border-0">
                        <td className="py-2 pr-3">{n.name}</td>
                        <td className="px-3 py-2 text-right">{n.here}</td>
                        <td className="px-3 py-2 text-right">
                          {n.twelveMonths}
                        </td>
                        <td className="px-3 py-2 text-right">{n.fairNumber}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="h-64 flex items-center justify-center text-muted-foreground">
                No earlier schedule had a holiday in it yet
              </div>
            )}
          </CardContent>
        </Card>

        {/* Staff Workload */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Users className="h-5 w-5 text-blue-600" />
              Staff Workload Distribution
            </CardTitle>
            <CardDescription>
              Total hours per staff — {periodLabel}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {data.staffWorkload.length > 0 ? (
              <BarChart
                data={data.staffWorkload}
                width={500}
                height={250}
                yAxisLabel="Hours"
              />
            ) : (
              <div className="h-64 flex items-center justify-center text-muted-foreground">
                No workload data available
              </div>
            )}
          </CardContent>
        </Card>

        {/* Compliance Metrics */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-red-600" />
              Compliance Overview
            </CardTitle>
            <CardDescription>{periodLabel}</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="space-y-3">
              <div className="flex items-center justify-between p-4 rounded-lg bg-red-50 dark:bg-red-950/20">
                <div>
                  <p className="text-sm font-medium">{RULES_AND_GAPS}</p>
                  <p className="text-xs text-muted-foreground">
                    Safety and legal rules broken, and shifts short of staff
                  </p>
                </div>
                <div
                  className={`text-2xl font-bold ${
                    data.complianceMetrics.hardViolations > 0
                      ? "text-red-700 dark:text-red-400"
                      : "text-green-700 dark:text-green-400"
                  }`}
                >
                  {data.complianceMetrics.hardViolations}
                </div>
              </div>

              <div className="flex items-center justify-between p-4 rounded-lg bg-amber-50 dark:bg-amber-950/20">
                <div>
                  <p className="text-sm font-medium">Fairness Flags</p>
                  <p className="text-xs text-muted-foreground">
                    Fairness / preference rule breaks
                  </p>
                </div>
                <div className="text-2xl font-bold text-amber-700 dark:text-amber-400">
                  {data.complianceMetrics.softViolations}
                </div>
              </div>

              <div className="flex items-center justify-between p-4 rounded-lg bg-orange-50 dark:bg-orange-950/20">
                <div>
                  <p className="text-sm font-medium">Overtime Instances</p>
                  <p className="text-xs text-muted-foreground">
                    Assignments flagged as overtime
                  </p>
                </div>
                <div className="text-2xl font-bold text-orange-700 dark:text-orange-400">
                  {data.complianceMetrics.overtimeInstances}
                </div>
              </div>

              <div className="flex items-center justify-between p-4 rounded-lg bg-red-50 dark:bg-red-950/20">
                <div>
                  <p className="text-sm font-medium">Unfilled Shifts</p>
                  <p className="text-xs text-muted-foreground">
                    Shifts without coverage
                  </p>
                </div>
                <div className="text-2xl font-bold text-red-700 dark:text-red-400">
                  {data.complianceMetrics.unfilledShifts}
                </div>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
