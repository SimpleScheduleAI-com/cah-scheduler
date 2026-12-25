/**
 * The colours of the Weekend Distribution chart and the legend that explains
 * them, side by side so that they agree (1.41.2). Pure, for the page and its
 * route.
 */
const RED = "#ef4444";
const AMBER = "#f59e0b";
const BLUE = "#3B82F6";
const GRAY = "#94a3b8";

/** `held`: a regular nurse who is not weekend-exempt, whom the limit is for. */
export const weekendBarColor = (
  held: boolean,
  weekends: number,
  limit: number,
): string =>
  !held ? GRAY : weekends > limit ? RED : weekends === limit ? AMBER : BLUE;

export const weekendBarsLegend = (limit: number): string =>
  `Regular nurses: red over the weekend limit (${limit}), amber at it, blue under it. Gray: the limit is not for them. Per-diem nurses work the days they offered; agency and weekend-exempt nurses are gray too.`;
