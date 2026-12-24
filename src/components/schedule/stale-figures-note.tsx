import { formatStamp } from "@/lib/date/display";
import { staleFiguresLine } from "@/lib/scenarios/variant-wording";

/** On an option card and above the options: its figures are no longer today's. */
export function StaleFiguresNote({
  madeAt,
  className,
}: {
  madeAt: string;
  className?: string;
}) {
  return (
    <p
      className={`text-xs text-amber-700 dark:text-amber-400 ${className ?? ""}`}
    >
      {staleFiguresLine(formatStamp(madeAt))}
    </p>
  );
}
