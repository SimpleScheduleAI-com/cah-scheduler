/**
 * The import page's second download, the short-staffed sample (the demo
 * hospital minus SHORT_STAFFED_VACANCIES, served by
 * GET /api/import?sample=short-staffed).
 */
export const SHORT_STAFFED_SAMPLE_URL = "/api/import?sample=short-staffed";

/**
 * Whether the import page offers the short-staffed sample. The route serves it
 * only when the hospital has no staff (otherwise it exports the current data),
 * so the link shows only when GET /api/staff returned no rows. `staffRows` is
 * that row count, or null while loading or if the fetch failed: unknown hides
 * the link rather than offer a download that might be the hospital's own data.
 */
export function shouldOfferShortStaffedSample(
  staffRows: number | null,
): boolean {
  return staffRows === 0;
}
