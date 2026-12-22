"use client";

import { useEffect, useId, useRef, useState } from "react";
import { CheckIcon, ChevronDownIcon } from "lucide-react";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { initialActiveIndex, searchStaff } from "@/lib/staff/search";
import { roleLabel } from "@/lib/staffing/labels";
import { cn } from "@/lib/utils";

export interface StaffPickerPerson {
  id: string;
  firstName: string;
  lastName: string;
  /** Shown after the name, when the page has them, to tell two people apart. */
  role?: string | null;
  homeUnit?: string | null;
}

interface Row {
  id: string;
  name: string;
  detail: string;
}

function toRow(person: StaffPickerPerson): Row {
  return {
    id: person.id,
    name: `${person.firstName} ${person.lastName}`,
    detail: [person.role ? roleLabel(person.role) : null, person.homeUnit]
      .filter(Boolean)
      .join(" · "),
  };
}

function RowText({ row }: { row: Row }) {
  return (
    <span className="min-w-0 truncate">
      {row.name}
      {row.detail && (
        <span className="text-muted-foreground"> · {row.detail}</span>
      )}
    </span>
  );
}

/**
 * The one way a manager picks a person: a button that opens a text box with the
 * staff list under it. Typing part of a name narrows the list (`searchStaff`).
 */
export function StaffPicker({
  id,
  label,
  staff,
  value,
  onChange,
  placeholder,
  noneOption,
  disabled,
}: {
  /** Id of the button, for a <Label htmlFor>. */
  id?: string;
  /** What is being picked, for screen readers, e.g. "Staff member". */
  label: string;
  /** Who can be picked, in the order to list them. */
  staff: StaffPickerPerson[];
  /** The chosen person's id; "" = nobody yet. */
  value: string;
  onChange: (id: string) => void;
  placeholder: string;
  /** A first row that is not a person; hidden while a name is typed. */
  noneOption?: { id: string; label: string };
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const none: Row | null = noneOption
    ? { id: noneOption.id, name: noneOption.label, detail: "" }
    : null;
  const people = staff.map(toRow);
  const chosen =
    none?.id === value ? none : (people.find((p) => p.id === value) ?? null);

  return (
    // modal: inside a dialog the list could not be scrolled otherwise, because
    // the dialog blocks scrolling of anything drawn outside it.
    <Popover open={open} onOpenChange={setOpen} modal>
      <PopoverTrigger asChild>
        <button
          type="button"
          id={id}
          disabled={disabled}
          data-slot="staff-picker"
          aria-label={`${label}: ${
            chosen
              ? [chosen.name, chosen.detail].filter(Boolean).join(", ")
              : placeholder
          }`}
          className="border-input focus-visible:border-primary focus-visible:ring-primary/20 dark:bg-input/30 hover:border-primary/50 flex h-10 w-full items-center justify-between gap-2 rounded-lg border-2 bg-transparent px-4 py-2 text-left text-sm shadow-sm transition-all outline-none hover:shadow-md focus-visible:shadow-md focus-visible:ring-4 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {chosen ? (
            <RowText row={chosen} />
          ) : (
            <span className="text-muted-foreground min-w-0 truncate">
              {placeholder}
            </span>
          )}
          <ChevronDownIcon className="text-muted-foreground size-4 shrink-0 opacity-50" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        aria-label={label}
        className="w-(--radix-popover-trigger-width) min-w-64 p-2"
      >
        <StaffPickerList
          label={label}
          none={none}
          people={people}
          value={value}
          onPick={(pickedId) => {
            setOpen(false);
            // As with a dropdown, picking the current person changes nothing.
            if (pickedId !== value) onChange(pickedId);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

/** The text box and list. Mounted each time the picker opens, so it starts empty. */
function StaffPickerList({
  label,
  none,
  people,
  value,
  onPick,
}: {
  label: string;
  none: Row | null;
  people: Row[];
  value: string;
  onPick: (id: string) => void;
}) {
  const listId = useId();
  const listRef = useRef<HTMLDivElement | null>(null);
  const [query, setQuery] = useState("");

  function rowsFor(text: string): Row[] {
    const found = searchStaff(people, text);
    return none && text.trim() === "" ? [none, ...found] : found;
  }

  const rows = rowsFor(query);
  const [active, setActive] = useState(() =>
    initialActiveIndex(
      rows.length,
      "",
      rows.findIndex((r) => r.id === value),
    ),
  );
  const optionId = (index: number) => `${listId}-${index}`;

  /** Scrolls the list only, never the dialog or page behind it. */
  function reveal(index: number) {
    const list = listRef.current;
    const option =
      list?.querySelectorAll<HTMLElement>('[role="option"]')[index];
    if (!list || !option) return;
    const bottom = option.offsetTop + option.offsetHeight;
    if (option.offsetTop < list.scrollTop) list.scrollTop = option.offsetTop;
    else if (bottom > list.scrollTop + list.clientHeight)
      list.scrollTop = bottom - list.clientHeight;
  }

  // On opening, bring the current choice into view.
  useEffect(() => {
    reveal(active);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function move(index: number) {
    setActive(index);
    reveal(index);
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    // A key that is still composing a character (accents, IME) is not a command.
    if (e.nativeEvent.isComposing) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (rows.length > 0) move(Math.min(active + 1, rows.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (rows.length > 0) move(Math.max(active - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const row = rows[active];
      if (row) onPick(row.id);
    }
  }

  return (
    <>
      <Input
        role="combobox"
        aria-label={`Type a name: ${label}`}
        aria-expanded
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={rows[active] ? optionId(active) : undefined}
        autoComplete="off"
        spellCheck={false}
        placeholder="Type a name…"
        value={query}
        onChange={(e) => {
          const text = e.target.value;
          const next = rowsFor(text);
          setQuery(text);
          setActive(
            initialActiveIndex(
              next.length,
              text,
              next.findIndex((r) => r.id === value),
            ),
          );
          if (listRef.current) listRef.current.scrollTop = 0;
        }}
        onKeyDown={onKeyDown}
        className="h-9 px-3"
      />
      <div
        id={listId}
        ref={listRef}
        role="listbox"
        aria-label={label}
        className="relative mt-2 max-h-[min(16rem,calc(var(--radix-popover-content-available-height,20.5rem)-4.5rem))] overflow-y-auto overscroll-contain"
      >
        {rows.map((row, i) => (
          <div
            key={row.id}
            id={optionId(i)}
            role="option"
            aria-selected={row.id === value}
            // Keep the cursor in the text box while clicking a row.
            onMouseDown={(e) => e.preventDefault()}
            onMouseMove={() => {
              if (i !== active) setActive(i);
            }}
            onClick={() => onPick(row.id)}
            className={cn(
              "flex cursor-default items-center justify-between gap-2 rounded-sm px-2 py-1.5 text-sm select-none",
              i === active && "bg-accent text-accent-foreground",
            )}
          >
            <RowText row={row} />
            {row.id === value && <CheckIcon className="size-4 shrink-0" />}
          </div>
        ))}
      </div>
      {rows.length === 0 && (
        <p
          role="status"
          className="text-muted-foreground px-2 py-3 text-center text-sm"
        >
          No staff found
        </p>
      )}
    </>
  );
}
