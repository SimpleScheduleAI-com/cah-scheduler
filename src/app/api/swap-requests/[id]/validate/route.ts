/**
 * GET /api/swap-requests/[id]/validate
 *
 * What approving a swap request would do, WITHOUT making any DB writes. The UI
 * shows it to the manager before the approval, which asks the same functions
 * (`swapRequestProblem`, `swapViolations`), so the two cannot disagree.
 *
 * Returns:
 *   { valid: true,  violations: [], effects, notes, openRequest?: true }
 *     effects: who gets what, one sentence each; notes: overtime, supervision
 *   { valid: false, violations: [...] }  rule violations
 *     (a request that is out of date is reported as one such violation)
 *   { valid: false, violations, effects?, notes?, notAgreed }  a nurse in it has
 *     not agreed yet. The rules are answered all the same, so the manager can
 *     tell the nurses early that the swap would not be allowed
 *   { valid: false, error: string }      not now (a schedule is being
 *     generated), data gap or not found
 */
import { db } from "@/db";
import { shiftSwapRequest } from "@/db/schema";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import {
  GENERATION_IN_PROGRESS_MESSAGE,
  generationBlockForSwap,
} from "@/lib/schedules/generation-status";
import {
  openSwapPreview,
  swapPreview,
  swapSides,
  swapViolations,
  type SwapViolation,
} from "@/lib/swap/swap-check";
import { isOpenSwap } from "@/lib/swap/swap-agreement";
import {
  swapNotAgreed,
  swapRequestProblem,
} from "@/lib/swap/swap-request-state";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  try {
    const existing = db
      .select()
      .from(shiftSwapRequest)
      .where(eq(shiftSwapRequest.id, id))
      .get();

    if (!existing) {
      return NextResponse.json(
        { valid: false, error: "Swap request not found" },
        { status: 404 },
      );
    }

    // Already decided, or a shift changed hands since the request was made:
    // the same check the approval makes. The other rules would be judged on the
    // wrong people, so this is the only thing reported.
    const problem = swapRequestProblem(id);
    if (problem) {
      return NextResponse.json({
        valid: false,
        violations: [
          {
            staffId: problem.staffId,
            staffName: problem.staffName,
            ruleId: "request-out-of-date",
            severity: "hard",
            description: problem.message,
          } satisfies SwapViolation,
        ],
        ...(isOpenSwap(existing) ? { openRequest: true } : {}),
      });
    }

    if (
      generationBlockForSwap([
        existing.requestingAssignmentId,
        existing.targetAssignmentId,
      ])
    ) {
      return NextResponse.json({
        valid: false,
        error: GENERATION_IN_PROGRESS_MESSAGE,
      });
    }

    // Open swap request: there is no colleague to check.
    if (isOpenSwap(existing)) {
      return NextResponse.json({
        valid: true,
        violations: [],
        openRequest: true,
        ...openSwapPreview(existing),
      });
    }

    const sides = swapSides(existing);
    if (!sides) {
      return NextResponse.json({
        valid: false,
        error: "Cannot validate swap: assignment or staff record not found",
      });
    }
    const violations = swapViolations(sides);
    const notAgreed = swapNotAgreed(id);
    return NextResponse.json({
      valid: violations.length === 0 && !notAgreed,
      violations,
      ...(violations.length === 0 ? swapPreview(sides) : {}),
      ...(notAgreed ? { notAgreed } : {}),
    });
  } catch (err) {
    console.error("[validate] Unhandled error:", err);
    return NextResponse.json(
      { valid: false, error: "Validation service error. Please try again." },
      { status: 500 },
    );
  }
}
