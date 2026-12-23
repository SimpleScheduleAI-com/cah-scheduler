/**
 * The words for a filled request whose replacement is off the shift again, and
 * nobody has asked for cover since. The same on the Callouts and Open Shifts pages.
 */
export const REPLACEMENT_LEFT = "Replacement left";
export const replacementLeftText = (name: string | null) =>
  `${name || "The replacement"} no longer works this shift`;
