/**
 * The dashboard's "schedule ended" notice. When the unit already has a draft
 * whose dates cover today, what is missing is publishing it, so the notice says
 * that; otherwise it asks for the next period to be created and published.
 * Pure, so the wording is tested without a page.
 */

export interface EndedNoticeJson {
  endDate: string;
  daysAgo: number;
  /** Named when several units exist; absent for a one-unit hospital. */
  unit?: string;
  /** Present only when a draft of the unit covers today. */
  scheduleName?: string;
  draft?: { id: string; name: string };
}

export function endedNoticeText(notice: EndedNoticeJson): string {
  const { unit, scheduleName, draft } = notice;
  if (draft && scheduleName) {
    return `${unit ? `${unit}: ` : ""}"${scheduleName}" has ended. Publish "${draft.name}" to put the current period in front of your nurses.`;
  }
  return `${unit ? `${unit}: no` : "No"} schedule covers today — the last one ended ${notice.endDate}. Create and publish the next period`;
}
