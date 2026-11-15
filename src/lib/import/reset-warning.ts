/**
 * Whether the import page must show the "Data Reset" warning and ask for a
 * delete confirmation. The import replaces everything, so the warning only
 * means something when the database already holds staff.
 *
 * `staffRows` is the number of rows GET /api/staff returned (active or not),
 * or null while that is loading or if it failed. Unknown keeps the warning:
 * wrongly hiding it could delete data without telling the user.
 */
export function shouldWarnDataReset(staffRows: number | null): boolean {
  return staffRows === null || staffRows > 0;
}
