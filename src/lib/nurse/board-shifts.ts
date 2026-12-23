/**
 * The nurse's open-shift list, one card per shift and role. Two places open on
 * the same shift are two postings; as two cards they read as a mistake.
 */
export interface BoardShift {
  id: string;
  shiftId: string;
  date: string;
  shiftType: string;
  shiftName: string;
  startTime: string;
  endTime: string;
  unit: string;
  /** Role of the place that is open. */
  role: string;
  priority: string;
  interested: boolean;
  interestCount: number;
}

export interface BoardCard extends BoardShift {
  /** Every posting behind the card: a raised hand is for each of them. */
  postingIds: string[];
  /** Those where her hand is not raised yet. */
  withoutHer: string[];
}

export function boardCards(shifts: BoardShift[]): BoardCard[] {
  const cards = new Map<string, BoardCard>();
  for (const s of shifts) {
    const key = `${s.shiftId}|${s.role}`;
    const card = cards.get(key);
    if (!card) {
      cards.set(key, {
        ...s,
        postingIds: [s.id],
        withoutHer: s.interested ? [] : [s.id],
      });
      continue;
    }
    card.postingIds.push(s.id);
    if (!s.interested) card.withoutHer.push(s.id);
    // Her hand counts as raised only when it is on every place.
    card.interested = card.interested && s.interested;
    // The same nurses raise a hand for each place: count them once.
    card.interestCount = Math.max(card.interestCount, s.interestCount);
    if (s.priority === "urgent") card.priority = "urgent";
  }
  return [...cards.values()];
}
