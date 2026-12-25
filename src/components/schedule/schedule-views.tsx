"use client";

import { useState } from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

export type ScheduleView = "nurse" | "day";
const KEY = "schedule-view";

function savedView(): ScheduleView {
  try {
    return localStorage.getItem(KEY) === "day" ? "day" : "nurse";
  } catch {
    // No storage here (private window, blocked): the usual view.
    return "nurse";
  }
}

/**
 * Which view is in front, and the way to change it. The last choice is kept in
 * this browser, for every schedule. The page draws nothing of a schedule before
 * it has loaded in the browser, so the choice can be read at once.
 */
export function useScheduleView(): [
  ScheduleView,
  (next: ScheduleView) => void,
] {
  const [view, setView] = useState<ScheduleView>(savedView);
  return [
    view,
    (next) => {
      setView(next);
      try {
        localStorage.setItem(KEY, next);
      } catch {
        // The choice then lasts until the page is left.
      }
    },
  ];
}

/** The switch between the two views; only the one in front is on the page, so Print prints that one. */
export function ScheduleViews({
  view,
  onViewChange,
  byNurse,
  byDay,
  aside,
}: {
  view: ScheduleView;
  onViewChange: (next: ScheduleView) => void;
  byNurse: React.ReactNode;
  byDay: React.ReactNode;
  /** One line beside the switch, so it takes no height from the grid. */
  aside?: React.ReactNode;
}) {
  return (
    <Tabs
      value={view}
      onValueChange={(next) => onViewChange(next === "day" ? "day" : "nurse")}
      className="min-w-0 print:block"
    >
      <div className="mb-2 flex items-center gap-x-4 gap-y-2 max-md:flex-wrap print:hidden">
        <TabsList aria-label="View of the schedule">
          <TabsTrigger value="nurse" className="px-4">
            By nurse
          </TabsTrigger>
          <TabsTrigger value="day" className="px-4">
            By day
          </TabsTrigger>
        </TabsList>
        {aside}
      </div>
      <TabsContent value="nurse" className="min-w-0">
        {byNurse}
      </TabsContent>
      <TabsContent value="day" className="min-w-0">
        {byDay}
      </TabsContent>
    </Tabs>
  );
}
