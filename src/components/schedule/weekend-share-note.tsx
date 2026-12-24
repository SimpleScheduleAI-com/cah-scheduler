import {
  holidayShareWords,
  weekendShareWords,
  type NamedLine,
  type WeekendShareWhere,
} from "@/lib/scenarios/variant-wording";
import type {
  HolidayShareFigures,
  WeekendShareFigures,
} from "@/lib/scenarios/fairness-order";

/**
 * Weekends per regular nurse, who is still far below her share (1.33.0) and who
 * is not in the share (1.33.2), then holidays over twelve months (1.36.0), on
 * the option cards and the schedule page. Who and how many is read at once; the
 * reasons open under a question (1.38.0). Nothing when there are no figures
 * (options stored before, or an empty schedule).
 */
export function WeekendShareNote({
  share,
  holidays,
  names,
  where,
  className,
}: {
  share: WeekendShareFigures | null | undefined;
  holidays?: HolidayShareFigures | null;
  names: Record<string, string>;
  where: WeekendShareWhere;
  className?: string;
}) {
  const words = weekendShareWords(share, names, where);
  const holidayWords = holidayShareWords(holidays, names, where);
  if (!words && !holidayWords) return null;
  return (
    <div className={className}>
      {words && (
        <>
          {words.range && <p>{words.range}</p>}
          <NamedNurses line={words.low} />
          <NamedNurses line={words.high} />
          <NamedNurses line={words.outside} />
        </>
      )}
      {holidayWords && (
        <>
          <p>{holidayWords.range}</p>
          <NamedNurses line={holidayWords.low} />
          <NamedNurses line={holidayWords.high} />
        </>
      )}
    </div>
  );
}

function NamedNurses({ line }: { line: NamedLine | null }) {
  if (!line) return null;
  if (line.brief)
    return (
      <div>
        <p>{line.brief}</p>
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer">{line.ask}</summary>
          <ul>
            {line.reasons?.map((text, i) => (
              <li key={i}>{text}</li>
            ))}
          </ul>
        </details>
      </div>
    );
  return (
    <>
      <p>{line.shown}</p>
      {line.more && (
        <details>
          <summary className="cursor-pointer">{line.more}</summary>
          <ul className="text-xs text-muted-foreground">
            {line.rest.map((text, i) => (
              <li key={i}>{text}</li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}
