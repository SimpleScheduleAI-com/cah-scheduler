/**
 * What the manager's approval window says at the top and whether it offers
 * Approve, from the answer of GET /api/swap-requests/[id]/validate.
 */
export function approvalWindow(state: {
  validating: boolean;
  /** Why nothing can be said or done now. */
  error: string | null;
  /** How many rules the swap would break. */
  violations: number;
  valid: boolean;
  openRequest: boolean;
  /** A nurse in the swap has not agreed yet. */
  waiting: boolean;
}): {
  title: string;
  description: string;
  /** Who would get which shift. */
  showPreview: boolean;
  canApprove: boolean;
} {
  const closed = { showPreview: false, canApprove: false };
  if (state.validating)
    return {
      ...closed,
      title: "Checking Rules…",
      description: "Validating shift compatibility…",
    };
  if (state.error)
    return {
      ...closed,
      title: "Cannot Approve Swap",
      description: state.error,
    };
  if (state.violations > 0)
    return {
      ...closed,
      title: "Swap Cannot Be Approved",
      description: "This swap cannot go ahead, for the reasons below.",
    };
  if (state.waiting)
    return {
      title: "Not Agreed Yet",
      description:
        "A swap goes ahead only when both nurses agree. The rules are already checked below.",
      showPreview: true,
      canApprove: false,
    };
  return {
    title: "Confirm Approval",
    description: state.openRequest
      ? "This is an open request: no colleague gives a shift in return."
      : "Both nurses may take the other's shift.",
    showPreview: state.valid,
    canApprove: state.valid,
  };
}
