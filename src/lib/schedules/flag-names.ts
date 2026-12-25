/**
 * The flags of the rules in a nurse manager's words. The rules keep their names
 * on the Rules page; here they are read beside people's names.
 */
const PLAIN: Record<string, string> = {
  "Extra Hours Above FTE": "Hours above contract in a single week",
  "Minimize Float Assignments": "Shifts outside the home unit",
};

export const flagName = (ruleName: string): string =>
  PLAIN[ruleName] ?? ruleName;

/** "(0.9 FTE, 36h/week)" says the same thing twice; the hours are the plain one. */
export const flagSentence = (text: string): string =>
  text.replace(/\([\d.]+ FTE, /g, "(");
