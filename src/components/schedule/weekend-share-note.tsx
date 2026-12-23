import {
  weekendShareWords,
  type WeekendShareWhere,
} from "@/lib/scenarios/variant-wording";
import type { WeekendShareFigures } from "@/lib/scenarios/fairness-order";

/**
 * Weekends per regular nurse and who is still far below her share (1.33.0), on
 * the option cards and the schedule page. Nothing when there are no figures
 * (options stored before, or an empty schedule).
 */
export function WeekendShareNote({
  share,
  names,
  where,
  className,
}: {
  share: WeekendShareFigures | null | undefined;
  names: Record<string, string>;
  where: WeekendShareWhere;
  className?: string;
}) {
  const words = weekendShareWords(share, names, where);
  if (!words) return null;
  return (
    <div className={className}>
      <p>{words.range}</p>
      {words.low && <p>{words.low}</p>}
      {words.more && (
        <details>
          <summary className="cursor-pointer">{words.more}</summary>
          <ul className="text-xs text-muted-foreground">
            {words.rest.map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
