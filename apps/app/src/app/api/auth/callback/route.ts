import type { NextRequest, NextResponse } from "next/server";
import { handleGoogleAuthCallback } from "../../../../lib/google-auth";

export async function GET(request: NextRequest): Promise<NextResponse> {
  return handleGoogleAuthCallback(request);
}
