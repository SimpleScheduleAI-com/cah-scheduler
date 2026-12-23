import Link from "next/link";
import { Button } from "@/components/ui/button";
import { QueueLineCard } from "@/components/queue/queue-line-card";
import type { QueueLine } from "@/lib/queue/queue-line";

/** The dashboard's "Needs attention": the first lines, and the way to the rest. */
export function AttentionList({
  lines,
  total,
}: {
  lines: QueueLine[];
  /** All of them, the ones not shown included. */
  total: number;
}) {
  return (
    <>
      {lines.length > 0 && (
        <ul className="mb-3 space-y-2">
          {lines.map((line) => (
            <QueueLineCard key={line.id} line={line} />
          ))}
        </ul>
      )}
      {total > lines.length && (
        <Button asChild size="sm" variant="outline" className="mb-3">
          <Link href="/queue">Show all ({total})</Link>
        </Button>
      )}
    </>
  );
}
