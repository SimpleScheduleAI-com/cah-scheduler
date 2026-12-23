"use client";

import * as React from "react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

/*
 * The table of the pages a manager works from (Leave, Callouts, Open Shifts,
 * Swaps, Staff). From a 768 px window (`md`) it is a table with fixed column
 * widths, so it always fits its box and nothing is pinned over anything: a row is
 * one or two lines, what belongs together shares a cell, and long free text is one
 * line that opens on a click. Between 768 and 1024 px the menu leaves little room:
 * a `wide` column waits for `lg`. Under 768 px each row is a card of four lines:
 * who and the status, what and when, one line of detail, the note and the buttons.
 */
function ListTable({ className, ...props }: React.ComponentProps<"table">) {
  return (
    <table
      data-slot="list-table"
      className={cn(
        "w-full table-fixed text-sm leading-[1.1rem] max-md:block max-md:text-[13px]",
        className,
      )}
      {...props}
    />
  );
}

function ListHeader({ children }: { children: React.ReactNode }) {
  return (
    <thead className="max-md:hidden">
      <tr className="border-b">{children}</tr>
    </thead>
  );
}

function ListHead({
  className,
  wide,
  ...props
}: React.ComponentProps<"th"> & { wide?: boolean }) {
  return (
    <th
      className={cn(
        "h-9 px-1.5 text-left align-middle font-medium xl:px-2",
        wide && "max-lg:hidden",
        className,
      )}
      {...props}
    />
  );
}

function ListBody(props: React.ComponentProps<"tbody">) {
  return (
    <tbody
      className="max-md:block max-md:space-y-2 md:[&_tr:last-child]:border-0"
      {...props}
    />
  );
}

function ListRow({ className, ...props }: React.ComponentProps<"tr">) {
  return (
    <tr
      data-slot="list-row"
      className={cn(
        "border-b hover:bg-accent/50 max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto] max-md:gap-x-2 max-md:gap-y-0.5 max-md:rounded-lg max-md:border max-md:px-3 max-md:py-2",
        className,
      )}
      {...props}
    />
  );
}

/** Where a cell goes on a card. */
const ON_CARD = {
  who: "max-md:col-start-1 max-md:row-start-1 font-medium",
  what: "max-md:col-span-2 max-md:row-start-2",
  detail: "max-md:col-span-2 max-md:row-start-3",
  note: "max-md:col-start-1 max-md:row-start-4 max-md:self-center",
  status: "max-md:contents",
  actions:
    "max-md:col-start-2 max-md:row-start-4 max-md:self-end max-md:justify-self-end",
  none: "max-md:hidden",
};

function ListCell({
  on,
  wide,
  className,
  ...props
}: React.ComponentProps<"td"> & {
  /** The cell's place on a card; "none" leaves it to the row's own window. */
  on: keyof typeof ON_CARD;
  /** Only where there is room for it: from 1024 px. */
  wide?: boolean;
}) {
  return (
    <td
      data-slot="list-cell"
      data-on={on}
      className={cn(
        "min-w-0 px-1.5 py-[3px] align-middle break-words max-md:block max-md:p-0 xl:px-2",
        ON_CARD[on],
        wide && "md:max-lg:hidden",
        className,
      )}
      {...props}
    />
  );
}

// globals.css gives a <div> its own line height, so the lines set theirs.
/** Two lines in a table, one on a card: "Mon, Dec 28 · Night Shift". */
function TwoLines({
  main,
  sub,
  subOnCard = true,
}: {
  main: React.ReactNode;
  sub?: React.ReactNode;
  /** False when the card says it elsewhere. */
  subOnCard?: boolean;
}) {
  return (
    <div className="max-md:flex max-md:items-baseline max-md:gap-1.5">
      <div
        className={cn(
          "leading-[1.1rem]",
          sub && subOnCard && "max-md:shrink-0",
        )}
      >
        {main}
      </div>
      {sub && (
        <div
          className={cn(
            "min-w-0 text-xs leading-4 font-normal text-muted-foreground max-md:before:content-['·_'] max-md:truncate",
            !subOnCard && "max-md:hidden",
          )}
        >
          {sub}
        </div>
      )}
    </div>
  );
}

/** Free text on one line; the whole text on hover, and in place on a click. */
function OneLine({
  text,
  className,
}: {
  text: string | null | undefined;
  className?: string;
}) {
  const [open, setOpen] = React.useState(false);
  if (!text) return null;
  return (
    <button
      type="button"
      title={text}
      aria-expanded={open}
      onClick={() => setOpen(!open)}
      className={cn(
        "block w-full max-w-full text-left text-xs leading-4 text-muted-foreground",
        open ? "break-words whitespace-normal" : "truncate",
        className,
      )}
    >
      {text}
    </button>
  );
}

/** A row the tutorial made. */
const PracticeBadge = () => (
  <Badge className="px-1.5 py-0 text-[10px]">Practice</Badge>
);

/** The badge (a long one wraps, it is never cut) and the line that explains it. */
function StatusCell({
  label,
  variant,
  note,
  children,
}: {
  label: string;
  variant: React.ComponentProps<typeof Badge>["variant"];
  note?: string | null;
  /** More badges beside it. */
  children?: React.ReactNode;
}) {
  return (
    <ListCell on="status">
      <div className="flex min-w-0 flex-wrap gap-1 max-md:col-start-2 max-md:row-start-1 max-md:max-w-36 max-md:justify-end max-md:self-start">
        <Badge
          variant={variant}
          className="max-w-full shrink rounded-xl px-2 py-px text-left break-words whitespace-normal"
        >
          {label}
        </Badge>
        {children}
      </div>
      {note && (
        <div className="min-w-0 max-md:col-start-1 max-md:row-start-4 max-md:self-center md:mt-0.5">
          <OneLine text={note} />
        </div>
      )}
    </ListCell>
  );
}

export {
  ListTable,
  ListHeader,
  ListHead,
  ListBody,
  ListRow,
  ListCell,
  TwoLines,
  OneLine,
  PracticeBadge,
  StatusCell,
};
