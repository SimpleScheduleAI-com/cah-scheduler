"use client";

import { useState } from "react";
import { FoldedNote } from "@/components/schedule/folded-line";
import type {
  CompareRow,
  DetailItem,
  DetailRow,
  DetailSection,
} from "@/lib/scenarios/variant-wording";

/** Rows of a list shown before "Show all". */
export const DETAIL_ROWS_SHOWN = 8;

/** A figure longer than this goes on its own line under what it is of. */
const BESIDE_MAX = 22;
/** What fits on one line of the narrowest card; only a longer reason in words may wrap. */
const ONE_LINE_MAX = 36;

/**
 * "More detail" on an option card, closed until it is asked for: short
 * headings, the nurses under them one per row, the reasons behind a question.
 * Nothing when there is nothing to say (an option stored without figures).
 */
export function OptionDetail({ sections }: { sections: DetailSection[] }) {
  if (sections.length === 0) return null;
  return (
    <details className="border-t pt-2">
      <summary className="cursor-pointer text-sm font-medium">
        More detail
      </summary>
      <div className="mt-2 space-y-4 text-sm break-words">
        {sections.map(({ heading, items }) => (
          <section key={heading} className="space-y-1.5">
            <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              {heading}
            </h3>
            {items.map((item, i) => (
              <Item key={i} item={item} />
            ))}
          </section>
        ))}
      </div>
    </details>
  );
}

function Item({ item }: { item: DetailItem }) {
  if (item.kind === "text")
    return <p className="text-xs text-muted-foreground">{item.text}</p>;
  if (item.kind === "folded") return <FoldedNote line={item.line} />;
  if (item.kind === "row")
    return (
      <div>
        <DetailRows rows={[item.row]} />
        {item.fold && (
          <Why ask={item.fold.ask}>
            <p>
              {item.fold.why.charAt(0).toUpperCase() + item.fold.why.slice(1)}.
            </p>
          </Why>
        )}
      </div>
    );
  return (
    <div className={item.heading ? "pt-1" : undefined}>
      {item.heading && <h4 className="text-xs font-medium">{item.heading}</h4>}
      <DetailRows rows={item.rows} />
      {item.ask && (
        <Why ask={item.ask}>
          <Reasons reasons={item.reasons ?? []} />
        </Why>
      )}
    </div>
  );
}

export function Reasons({ reasons }: { reasons: string[] }) {
  return (
    <ul className="space-y-0.5">
      {reasons.map((text, i) => (
        <li key={i}>{text}</li>
      ))}
    </ul>
  );
}

/** Where Cost Optimized is less fair: one measure per row, both figures beside it. */
export function LessFairTable({ rows }: { rows: CompareRow[] }) {
  if (rows.length === 0) return null;
  const figure = "pl-3 text-right align-top whitespace-nowrap";
  return (
    <div>
      <p className="font-medium">Less fair than Fairness Optimized</p>
      <table className="mt-1 w-full text-xs">
        <thead>
          <tr className="align-bottom text-muted-foreground">
            <td className="w-full" />
            <th scope="col" className="pl-3 text-right font-normal">
              This option
            </th>
            <th scope="col" className="pl-3 text-right font-normal">
              Fairness Optimized
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.label}>
              <th scope="row" className="py-px text-left font-normal">
                {r.label}
              </th>
              <td className={figure}>{r.cost}</td>
              <td className={figure}>{r.fairness}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Why({
  ask,
  children,
}: {
  ask: string;
  children: React.ReactNode;
}) {
  return (
    <details className="text-xs text-muted-foreground">
      <summary className="cursor-pointer">{ask}</summary>
      {children}
    </details>
  );
}

/**
 * What on the left, its figure on the right; the label wraps, a figure never
 * does. When one figure of a list is long, every one of that list is on its own
 * line under its label, so that a list reads one way.
 */
export function DetailRows({ rows }: { rows: DetailRow[] }) {
  const [all, setAll] = useState(false);
  const under = rows.some((r) => r.figure.length > BESIDE_MAX);
  return (
    <>
      <ul className="space-y-0.5">
        {(all ? rows : rows.slice(0, DETAIL_ROWS_SHOWN)).map((r, i) => (
          <li
            key={i}
            className={under ? undefined : "flex justify-between gap-3"}
          >
            <span className={under ? "block" : "min-w-0"}>{r.name}</span>
            <span
              className={`${under ? "block pl-3 text-muted-foreground" : "shrink-0 text-right"}${r.figure.length > ONE_LINE_MAX ? "" : " whitespace-nowrap"}`}
            >
              {r.figure}
            </span>
          </li>
        ))}
      </ul>
      {rows.length > DETAIL_ROWS_SHOWN && (
        <button
          type="button"
          className="text-xs text-primary underline"
          onClick={() => setAll(!all)}
        >
          {all ? "Show fewer" : `Show all (${rows.length})`}
        </button>
      )}
    </>
  );
}
