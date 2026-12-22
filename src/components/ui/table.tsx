"use client";

import * as React from "react";

import { cn } from "@/lib/utils";

function Table({ className, ...props }: React.ComponentProps<"table">) {
  return (
    <div
      data-slot="table-container"
      className="relative isolate w-full overflow-x-auto"
    >
      <table
        data-slot="table"
        className={cn("w-full caption-bottom text-sm", className)}
        {...props}
      />
    </div>
  );
}

function TableHeader({ className, ...props }: React.ComponentProps<"thead">) {
  return (
    <thead
      data-slot="table-header"
      className={cn("[&_tr]:border-b", className)}
      {...props}
    />
  );
}

function TableBody({ className, ...props }: React.ComponentProps<"tbody">) {
  return (
    <tbody
      data-slot="table-body"
      className={cn("[&_tr:last-child]:border-0", className)}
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
  return (
    <tr
      data-slot="table-row"
      className={cn(
        "hover:bg-accent/50 data-[state=selected]:bg-muted border-b transition-all duration-150 hover:shadow-sm",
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

function TableCell({ className, ...props }: React.ComponentProps<"td">) {
  return (
    <td
      data-slot="table-cell"
      className={cn(
        "p-2 align-middle whitespace-nowrap [&:has([role=checkbox])]:pr-0 [&>[role=checkbox]]:translate-y-[2px]",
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

/** Header cell of the pinned actions column. */
function TableActionsHead({
  className,
  children,
  ...props
}: React.ComponentProps<"th">) {
  return (
    <TableHead
      {...props}
      data-slot="table-actions"
      className={cn(pinnedActions, className)}
    >
      {children ?? <span className="sr-only">Actions</span>}
    </TableHead>
  );
}

/** The cell with a row's buttons. Use it for every row action. */
function TableActionsCell({ className, ...props }: React.ComponentProps<"td">) {
  return (
    <TableCell
      {...props}
      data-slot="table-actions"
      className={cn(pinnedActions, className)}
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
