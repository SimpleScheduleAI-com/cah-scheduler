/**
 * Reading a per-diem nurse's saved days before they are edited, for the nurse's
 * page and the manager's dialog. A save replaces everything she offered, so it
 * is allowed only once the saved days are on the screen.
 */
import { fetchJson } from "@/lib/fetch-json";

export type AvailabilityLoad = "loading" | "failed" | "loaded";

/** The stored rows. Throws on any failure: a failure is never an empty list. */
export async function loadAvailabilityRows<T>(staffId?: string): Promise<T[]> {
  const query = staffId ? `?staffId=${encodeURIComponent(staffId)}` : "";
  const rows = await fetchJson<unknown>(`/api/prn-availability${query}`);
  if (!Array.isArray(rows)) throw new Error("Availability was not a list");
  return rows as T[];
}

export function maySaveAvailability(state: {
  load: AvailabilityLoad;
  staffId: string | null;
  submitting: boolean;
}): boolean {
  return state.load === "loaded" && !!state.staffId && !state.submitting;
}
