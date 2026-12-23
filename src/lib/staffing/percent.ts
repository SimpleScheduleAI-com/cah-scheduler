/**
 * Whole percents of places filled (1.33.2). 100 means every place is filled:
 * anything less is rounded down, so 251 of 252 reads 99, not 100. The one rule
 * for every fill or coverage percentage on screen.
 */

/** Guards the floor against float noise such as 56.99999999999999. */
const EPS = 1e-9;

/** A share from 0 to 1 as a whole percent, rounded down. */
export const wholePercent = (share: number): number =>
  Math.floor(share * 100 + EPS);

/** Places filled out of places needed; 0 when none is needed. */
export const filledPercent = (filled: number, total: number): number =>
  total > 0 ? wholePercent(filled / total) : 0;
