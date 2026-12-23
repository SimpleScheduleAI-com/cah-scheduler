import { NextResponse } from "next/server";
import { swapColleagues } from "@/lib/swap/swap-colleagues";

/**
 * GET /api/swap-colleagues?assignmentId=…: who the manager can name for a swap
 * of this shift. Managers only (nurses are refused by lib/auth/roles.ts; theirs
 * is /api/my/swap-options).
 */
export async function GET(request: Request) {
  const assignmentId =
    new URL(request.url).searchParams.get("assignmentId") ?? "";
  const answer = swapColleagues(assignmentId);
  return answer
    ? NextResponse.json(answer)
    : NextResponse.json(
        { error: "That shift was not found." },
        { status: 404 },
      );
}
