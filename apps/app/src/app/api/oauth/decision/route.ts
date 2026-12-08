import type { NextRequest, NextResponse } from "next/server";
import { handleOAuthDecisionPost } from "../../../../lib/oauth-decision-route";

export async function POST(request: NextRequest): Promise<NextResponse> {
  return handleOAuthDecisionPost(request);
}
