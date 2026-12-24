/**
 * The import page's second download, the short-staffed sample (the demo
 * hospital minus SHORT_STAFFED_VACANCIES, served by
 * GET /api/import?sample=short-staffed, staff or no staff).
 */
export const SHORT_STAFFED_SAMPLE_URL = "/api/import?sample=short-staffed";

/**
 * What the first download on the import page is (GET /api/import): a sample
 * roster while the hospital has no staff, its own data after that. `staffRows`
 * is the row count of GET /api/staff, null while it is not known: then the
 * words fit both.
 */
export function firstDownload(staffRows: number | null): {
  title: string;
  description: string;
  button: string;
} {
  if (staffRows === 0)
    return {
      title: "Step 1: Get the sample roster",
      description:
        "A made-up hospital with 46 staff, filled in. Import it as it is to try the app, or type your own staff over it: the import reads this layout.",
      button: "Download sample roster (.xlsx)",
    };
  if (staffRows === null)
    return {
      title: "Step 1: Get the Excel file",
      description: "The layout the import reads.",
      button: "Download the Excel file (.xlsx)",
    };
  return {
    title: "Step 1: Get your current data",
    description:
      "Your hospital's staff, units and holidays as they are now, in the layout the import reads. Change it and import it again.",
    button: "Download current data (.xlsx)",
  };
}
