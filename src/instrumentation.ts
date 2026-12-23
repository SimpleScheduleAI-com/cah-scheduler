/**
 * Runs once per server start (Next.js `register()`). Closes every generation
 * job the last run left pending or running (no job can be alive at boot),
 * gives every unit already in the database its default shifts and grid when it
 * has none, tidies staff unit names, adds the Unit Qualification rule row when
 * it is missing, and logs one line saying what it did, so a unit created before
 * this existed can be scheduled. Then clears the posting date of schedules that
 * were withdrawn before 1.34.0 (repair-posting-dates.ts). Never throws: a failure is logged and the
 * server starts anyway.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    // `next build` evaluates this too; it must not touch the database.
    if (process.env.NEXT_PHASE === "phase-production-build") return;
    try {
      const { runStartupUnitChecks } = await import("@/lib/units/setup");
      runStartupUnitChecks();
    } catch (err) {
      console.error("[startup] unit checks failed:", err);
    }
    try {
      const { repairPostingDates } =
        await import("@/lib/history/repair-posting-dates");
      const n = repairPostingDates();
      if (n > 0)
        console.log(
          `[startup] posting date cleared on ${n} withdrawn schedule(s)`,
        );
    } catch (err) {
      console.error("[startup] posting dates not checked:", err);
    }
  }
}
