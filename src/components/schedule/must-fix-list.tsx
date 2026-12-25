"use client";

import { useState } from "react";
import type { FixLine, MustFix } from "@/lib/schedules/must-fix";

/** How many lines are listed before "Show all". */
const SHOWN = 12;

/** Everything to fix, under the grid of either view; a line opens its shift. */
export function MustFixList<S>({
  fix,
  published,
  onShiftClick,
}: {
  fix: MustFix<S>;
  /** Then nothing waits for publishing, and all are one list. */
  published: boolean;
  onShiftClick: (shift: S) => void;
}) {
  const [all, setAll] = useState(false);
  const total = fix.blocking.length + fix.gaps.length;
  if (total === 0) return null;

  const parts = published
    ? [{ heading: null, lines: [...fix.blocking, ...fix.gaps] }]
    : [
        { heading: "Before you can publish", lines: fix.blocking },
        {
          heading: "Open gaps: fill, or publish with a reason",
          lines: fix.gaps,
        },
      ];
  let left = all ? total : SHOWN;

  return (
    <section
      id="still-to-fix"
      tabIndex={-1}
      aria-label="Still to fix"
      className="mt-3 scroll-mt-24 text-sm outline-none print:hidden"
    >
      <p className="font-semibold text-red-700 dark:text-red-400">
        Still to fix ({total}): click a line to open the shift
      </p>
      {parts.map(({ heading, lines }) => {
        const shown = lines.slice(0, left);
        left -= shown.length;
        return shown.length === 0 ? null : (
          <div key={heading ?? "all"} className="mt-1.5">
            {heading && (
              <p className="font-medium">
                {heading} ({lines.length})
              </p>
            )}
            <ul className="gap-x-6 sm:columns-2 xl:columns-3">
              {shown.map((line, i) => (
                <li key={i} className="break-inside-avoid">
                  <Line line={line} onShiftClick={onShiftClick} />
                </li>
              ))}
            </ul>
          </div>
        );
      })}
      {total > SHOWN && (
        <button
          type="button"
          onClick={() => setAll(!all)}
          className="mt-1 cursor-pointer text-xs font-medium text-primary underline"
        >
          {all ? "Show fewer" : `Show all ${total}`}
        </button>
      )}
    </section>
  );
}

function Line<S>({
  line: { shift, text },
  onShiftClick,
}: {
  line: FixLine<S>;
  onShiftClick: (shift: S) => void;
}) {
  if (!shift) return <span>{text}</span>;
  return (
    <button
      type="button"
      onClick={() => onShiftClick(shift)}
      className="cursor-pointer text-left underline-offset-2 hover:underline"
    >
      {text}
    </button>
  );
}
