"use client";

import * as React from "react";

import { cn } from "@/lib/utils";

/*
 * A `stacked` table is a list of cards while its own box is narrower than 64rem
 * (`@5xl/table`, 1024 px: the box, not the window, because the menu takes part of
 * it): each row a card with one "label: value" line per cell and the buttons at
 * the bottom. From 64rem it is a table with the pinned buttons. The pinned column
 * covers what lies under it, so a table that would not fit must not be one: from
 * 64rem its cells wrap to stay inside. Give every TableCell a `label`.
 */
const Stacked = React.createContext(false);

function Table({
  className,
  stacked = false,
  ...props
}: React.ComponentProps<"table"> & { stacked?: boolean }) {
  return (
    <Stacked.Provider value={stacked}>
      <div
        data-slot="table-container"
        className={cn(
          "relative isolate w-full overflow-x-auto",
          stacked && "@container/table",
        )}
      >
        <table
          data-slot="table"
          className={cn(
            "w-full caption-bottom text-sm",
            stacked && "@max-5xl/table:block",
            className,
          )}
          {...props}
        />
      </div>
    </Stacked.Provider>
  );
}

function TableHeader({ className, ...props }: React.ComponentProps<"thead">) {
  const stacked = React.useContext(Stacked);
  return (
    <thead
      data-slot="table-header"
      className={cn(
        "[&_tr]:border-b",
        stacked && "@max-5xl/table:hidden",
        className,
      )}
      {...props}
    />
  );
}

function TableBody({ className, ...props }: React.ComponentProps<"tbody">) {
  const stacked = React.useContext(Stacked);
  return (
    <tbody
      data-slot="table-body"
      className={cn(
        stacked
          ? "@max-5xl/table:block @max-5xl/table:space-y-3 @5xl/table:[&_tr:last-child]:border-0"
          : "[&_tr:last-child]:border-0",
        className,
      )}
      {...props}
    />
  );
}

function TableFooter({ className, ...props }: React.ComponentProps<"tfoot">) {
  return (
    <tfoot
      data-slot="table-footer"
      className={cn(
        "bg-muted/50 border-t font-medium [&>tr]:last:border-b-0",
        className,
      )}
      {...props}
    />
  );
}

function TableRow({ className, ...props }: React.ComponentProps<"tr">) {
  const stacked = React.useContext(Stacked);
  return (
    <tr
      data-slot="table-row"
      className={cn(
        "hover:bg-accent/50 data-[state=selected]:bg-muted border-b transition-all duration-150 hover:shadow-sm",
        stacked &&
          "@max-5xl/table:block @max-5xl/table:rounded-lg @max-5xl/table:border @max-5xl/table:p-3",
        className,
      )}
      {...props}
    />
  );
}

function TableHead({ className, ...props }: React.ComponentProps<"th">) {
  return (
    <th
      data-slot="table-head"
      className={cn(
        "text-foreground h-10 px-2 text-left align-middle font-medium whitespace-nowrap [&:has([role=checkbox])]:pr-0 [&>[role=checkbox]]:translate-y-[2px]",
        className,
      )}
      {...props}
    />
  );
}

function TableCell({
  className,
  label,
  ...props
}: React.ComponentProps<"td"> & {
  /** What the value is, shown beside it on a card of a stacked table. */
  label?: string;
}) {
  const stacked = React.useContext(Stacked) && label !== undefined;
  return (
    <td
      data-slot="table-cell"
      data-label={stacked ? label : undefined}
      className={cn(
        "p-2 align-middle whitespace-nowrap [&:has([role=checkbox])]:pr-0 [&>[role=checkbox]]:translate-y-[2px]",
        stacked &&
          "break-words whitespace-normal @max-5xl/table:relative @max-5xl/table:block @max-5xl/table:min-h-9 @max-5xl/table:py-1 @max-5xl/table:pr-0 @max-5xl/table:pl-28 @max-5xl/table:before:absolute @max-5xl/table:before:top-1.5 @max-5xl/table:before:left-0 @max-5xl/table:before:w-24 @max-5xl/table:before:text-xs @max-5xl/table:before:font-normal @max-5xl/table:before:text-muted-foreground @max-5xl/table:before:content-[attr(data-label)]",
        className,
      )}
      {...props}
    />
  );
}

/*
 * The column with a row's buttons stays at the right edge of the table while the
 * other columns scroll under it. The cell must be opaque and still show the
 * row's own color (hover, selected, a tinted row), which is often see-through:
 * `before` paints the card color, `after` paints the row's color over it,
 * inherited, so no page has to repeat its row colors here.
 */
const pinnedActions =
  "sticky right-0 z-10 bg-inherit pl-3 before:absolute before:inset-0 before:-z-20 before:bg-card after:absolute after:inset-0 after:-z-10 after:border-l after:border-border after:bg-inherit";

/* The same in a stacked table: pinned only from 64rem, a line of buttons before. */
const stackedActions =
  "@max-5xl/table:mt-2 @max-5xl/table:block @max-5xl/table:border-t @max-5xl/table:px-0 @max-5xl/table:pt-3 @max-5xl/table:pb-0 @max-5xl/table:[&>div]:flex-wrap @5xl/table:sticky @5xl/table:right-0 @5xl/table:z-10 @5xl/table:bg-inherit @5xl/table:pl-3 @5xl/table:before:absolute @5xl/table:before:inset-0 @5xl/table:before:-z-20 @5xl/table:before:bg-card @5xl/table:after:absolute @5xl/table:after:inset-0 @5xl/table:after:-z-10 @5xl/table:after:border-l @5xl/table:after:border-border @5xl/table:after:bg-inherit";

/** Header cell of the pinned actions column. */
function TableActionsHead({
  className,
  children,
  ...props
}: React.ComponentProps<"th">) {
  const stacked = React.useContext(Stacked);
  return (
    <TableHead
      {...props}
      data-slot="table-actions"
      className={cn(stacked ? stackedActions : pinnedActions, className)}
    >
      {children ?? <span className="sr-only">Actions</span>}
    </TableHead>
  );
}

/** The cell with a row's buttons. Use it for every row action. */
function TableActionsCell({ className, ...props }: React.ComponentProps<"td">) {
  const stacked = React.useContext(Stacked);
  return (
    <TableCell
      {...props}
      data-slot="table-actions"
      className={cn(stacked ? stackedActions : pinnedActions, className)}
    />
  );
}

function TableCaption({
  className,
  ...props
}: React.ComponentProps<"caption">) {
  return (
    <caption
      data-slot="table-caption"
      className={cn("text-muted-foreground mt-4 text-sm", className)}
      {...props}
    />
  );
}

export {
  Table,
  TableHeader,
  TableBody,
  TableFooter,
  TableHead,
  TableRow,
  TableCell,
  TableActionsHead,
  TableActionsCell,
  TableCaption,
};
