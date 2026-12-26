/**
 * "Getting-started steps" in the ? menu opens the checklist again (1.41.8), also
 * after the first schedule is published, when the Dashboard no longer shows it by
 * itself, and from any page. Kept for this browser tab until it is dismissed.
 */
const KEY = "fcg:reopened";
export const REOPEN_STEPS_EVENT = "reopen-getting-started";

export function reopenSteps(): void {
  try {
    sessionStorage.setItem(KEY, "true");
    localStorage.removeItem("fcg:dismissed");
  } catch {
    // storage blocked: the event below still opens it on the Dashboard
  }
  // `useOnboarding` hears a changed flag as a storage event.
  window.dispatchEvent(new StorageEvent("storage", { key: "fcg:dismissed" }));
  window.dispatchEvent(new Event(REOPEN_STEPS_EVENT));
}

export function stepsReopened(): boolean {
  try {
    return sessionStorage.getItem(KEY) === "true";
  } catch {
    return false;
  }
}

export function closeReopenedSteps(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // storage blocked: nothing was kept
  }
}
