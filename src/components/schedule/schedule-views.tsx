"use client";

import { useState } from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

type View = "nurse" | "day";
const KEY = "schedule-view";

function savedView(): View {
  try {
    return localStorage.getItem(KEY) === "day" ? "day" : "nurse";
  } catch {
    // No storage here (private window, blocked): the usual view.
    return "nurse";
  }
}

/**
 * The switch between the two views of a schedule. The last choice is kept in
 * this browser, for every schedule. Only the view in front is on the page, so
 * Print prints that one. Drawn after the schedule has loaded, never on the
 * server, so the choice can be read at once.
 */
export function ScheduleViews({
  byNurse,
  byDay,
}: {
  byNurse: React.ReactNode;
  byDay: React.ReactNode;
}) {
  const [view, setView] = useState<View>(savedView);
  const choose = (next: string) => {
    setView(next === "day" ? "day" : "nurse");
    try {
      localStorage.setItem(KEY, next);
    } catch {
      // The choice then lasts until the page is left.
    }
  };
  return (
    <Tabs value={view} onValueChange={choose} className="min-w-0 print:block">
      <TabsList aria-label="View of the schedule" className="mb-2 print:hidden">
        <TabsTrigger value="nurse" className="px-4">
          By nurse
        </TabsTrigger>
        <TabsTrigger value="day" className="px-4">
          By day
        </TabsTrigger>
      </TabsList>
      <TabsContent value="nurse" className="min-w-0">
        {byNurse}
      </TabsContent>
      <TabsContent value="day" className="min-w-0">
        {byDay}
      </TabsContent>
    </Tabs>
  );
}
