"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { LeaderTable } from "@/components/leader/leader-table";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { fetchJson } from "@/lib/fetch-json";
import type { LeaderSummary } from "@/lib/leader/leader-summary";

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
      {/* Here and not in globals.css: a page size rule is for every page printed. */}
      <style>{"@media print { @page { margin: 10mm; } }"}</style>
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
          <LeaderTable data={data} />
        )}
      </div>
    </div>
  );
}
