type TierColor = "blue" | "green" | "yellow" | "red";

/**
 * The census tiers a unit's shift may be set to: those the unit has an ACTIVE
 * band for, plus `current` (the tier already on the shift) so an old setting
 * still shows. A unit with no band for a tier (the sample ICU has no red) is
 * not offered it.
 */
export function tiersForUnit(
  bands: readonly { unit: string; color: TierColor; isActive: boolean }[],
  unit: string,
  current?: TierColor | null,
): TierColor[] {
  const offered = new Set<TierColor>(
    bands.filter((b) => b.unit === unit && b.isActive).map((b) => b.color),
  );
  if (current) offered.add(current);
  return (["blue", "green", "yellow", "red"] as const).filter((c) =>
    offered.has(c),
  );
}
