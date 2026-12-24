"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { InfoTip } from "@/components/ui/info-tip";
import { Skeleton } from "@/components/ui/skeleton";
import { QueueLineCard } from "@/components/queue/queue-line-card";
import { fetchJson } from "@/lib/fetch-json";
import {
  QUEUE_COUNT_HELP,
  QUEUE_KINDS,
  type ManagerQueue,
  type QueueKind,
  type QueueLine,
} from "@/lib/queue/queue-line";
import { countOf } from "@/lib/text/count";
import { useAutoRefresh } from "@/lib/use-auto-refresh";

const ALL = "";
const load = () => fetchJson<ManagerQueue>("/api/queue");

function Filter({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: [string, string][];
  onChange: (value: string) => void;
}) {
  return (
    <label className="flex items-center gap-2 text-sm">
      {label}
      <select
        className="h-9 rounded-md border border-input bg-card px-2 text-sm"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        {options.map(([id, words]) => (
          <option key={id} value={id}>
            {words}
          </option>
        ))}
      </select>
    </label>
  );
}

/** A second, quieter group under the list. */
function QuietGroup({
  title,
  help,
  lines,
}: {
  title: string;
  help: string;
  lines: QueueLine[];
}) {
  if (lines.length === 0) return null;
  return (
    <section className="mt-8">
      <h2 className="text-base font-semibold">
        {title} ({lines.length})
      </h2>
      <p className="mb-2 text-sm text-muted-foreground">{help}</p>
      <ul className="space-y-2">
        {lines.map((line) => (
          <QueueLineCard key={line.id} line={line} quiet />
        ))}
      </ul>
    </section>
  );
}

export default function QueuePage() {
  const [queue, setQueue] = useState<ManagerQueue | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [unit, setUnit] = useState(ALL);
  const [kind, setKind] = useState(ALL);

  const show = useCallback((fresh: ManagerQueue) => {
    setQueue(fresh);
    setError(null);
    // The menu reads its badges again, so "To do" shows the number on this page.
    window.dispatchEvent(new Event("onboarding-refresh"));
  }, []);
  const read = useCallback(async () => {
    setLoading(true);
    try {
      show(await load());
    } catch {
      setError(
        "Couldn't load the list. The server may be restarting. Try again in a moment.",
      );
    } finally {
      setLoading(false);
    }
  }, [show]);
  useEffect(() => {
    void read();
  }, [read]);
  useAutoRefresh({ load, apply: show, busy: loading });

  if (error && !queue)
    return (
      <div className="flex flex-col items-start gap-3 py-12">
        <p className="text-sm text-destructive">{error}</p>
        <Button variant="outline" size="sm" onClick={read}>
          Try again
        </Button>
      </div>
    );

  const shown = (lines: QueueLine[]) =>
    lines.filter(
      (l) =>
        (unit === ALL || l.unit === unit) && (kind === ALL || l.kind === kind),
    );
  const toDo = queue ? shown(queue.toDo) : [];
  const filtered = unit !== ALL || kind !== ALL;

  return (
    <div className="max-w-4xl">
      <h1 className="text-2xl font-bold">To do</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        Everything that waits for you, the soonest shift first.{" "}
        <InfoTip label="What do the numbers in the menu count?">
          {QUEUE_COUNT_HELP}
        </InfoTip>
      </p>
      <div className="my-4 flex flex-wrap items-center gap-4">
        {queue && queue.units.length > 1 && (
          <Filter
            label="Unit"
            value={unit}
            onChange={setUnit}
            options={[
              [ALL, "All units"],
              ...queue.units.map((u): [string, string] => [u, u]),
            ]}
          />
        )}
        <Filter
          label="Show"
          value={kind}
          onChange={setKind}
          options={[
            [ALL, "Everything"],
            ...(Object.keys(QUEUE_KINDS) as QueueKind[]).map(
              (k): [string, string] => [k, `${QUEUE_KINDS[k]}s`],
            ),
          ]}
        />
      </div>

      {!queue ? (
        <div className="space-y-2" aria-label="Loading">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-20 w-full" />
          ))}
        </div>
      ) : (
        <>
          {toDo.length === 0 ? (
            <p className="rounded-lg border bg-card p-6 text-sm">
              {filtered
                ? "Nothing waits for you with this filter."
                : "Nothing waits for you."}
            </p>
          ) : (
            <>
              <p className="mb-2 text-sm font-medium">
                {countOf(toDo.length, "line")}
              </p>
              <ul className="space-y-2">
                {toDo.map((line) => (
                  <QueueLineCard key={line.id} line={line} />
                ))}
              </ul>
            </>
          )}
          <QuietGroup
            title="Waiting for a nurse"
            help="Swaps you can decide once both nurses have agreed."
            lines={shown(queue.waiting)}
          />
          <QuietGroup
            title="The shift is over"
            help="These were never closed. Close them on their page to keep your records right."
            lines={shown(queue.over)}
          />
        </>
      )}
    </div>
  );
}
