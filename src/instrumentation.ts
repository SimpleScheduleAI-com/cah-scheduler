/**
 * Runs once per server start (Next.js `register()`). Gives every unit already
 * in the database its default shifts and grid when it has none, so a unit
 * created before this existed can be scheduled. Never throws: a failure is
 * logged and the server starts anyway.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  // `next build` evaluates this too; it must not touch the database.
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  try {
    const { ensureAllUnitDefaults } = await import("@/lib/units/setup");
    const made = ensureAllUnitDefaults();
    if (made.shiftsCreated > 0 || made.bandsCreated > 0) {
      console.log(
        `[startup] unit defaults: ${made.shiftsCreated} shifts and ${made.bandsCreated} census bands created across ${made.units} units`,
      );
    }
  } catch (err) {
    console.error("[startup] unit defaults failed:", err);
  }
}
