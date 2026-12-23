import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { QUEUE_KINDS, type QueueLine } from "@/lib/queue/queue-line";

/** Red: starts within 24 hours, or no charge nurse or supervisor. Amber: within 7 days. */
function edgeOf(line: QueueLine, quiet: boolean): string {
  if (quiet) return "border-l-muted-foreground/30";
  if (line.safety || line.startsIn.urgency === "now") return "border-l-red-500";
  if (line.startsIn.urgency === "week") return "border-l-amber-500";
  return "border-l-muted-foreground/40";
}

/**
 * One line of the To do list, on its page and on the dashboard. One button: the
 * page where it is decided. `quiet` is for lines the manager need not act on now.
 */
export function QueueLineCard({
  line,
  quiet = false,
}: {
  line: QueueLine;
  quiet?: boolean;
}) {
  // A gap says what is missing itself; the other kinds add it.
  const missing = line.kind === "gap" ? "" : line.gaps.join(", ");
  return (
    <li
      className={cn(
        "flex flex-col gap-3 rounded-lg border border-l-4 bg-card p-3 sm:flex-row sm:items-center",
        edgeOf(line, quiet),
      )}
    >
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
          <Badge variant="outline">{QUEUE_KINDS[line.kind]}</Badge>
          {line.unit && <span className="font-medium">{line.unit}</span>}
          <span className="text-muted-foreground">{line.when}</span>
        </div>
        <p className="mt-1 text-sm font-medium break-words">{line.what}</p>
        {missing && (
          <p className="text-sm text-red-700 dark:text-red-400">
            On this shift: {missing}.
          </p>
        )}
        <p className="text-xs text-muted-foreground">
          <span
            className={
              !quiet && line.startsIn.urgency === "now"
                ? "font-semibold text-red-700 dark:text-red-400"
                : undefined
            }
          >
            {quiet && line.startsIn.text === "has started"
              ? "This shift is over"
              : line.startsIn.text.charAt(0).toUpperCase() +
                line.startsIn.text.slice(1)}
          </span>
          {line.waited && ` · waiting for ${line.waited}`}
        </p>
      </div>
      <Button asChild size="sm" variant="outline" className="shrink-0">
        <Link href={line.href}>{line.action}</Link>
      </Button>
    </li>
  );
}
