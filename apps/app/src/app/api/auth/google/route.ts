import type { NextRequest, NextResponse } from "next/server";
import { handleGoogleAuthStart } from "../../../../lib/google-auth";

export async function POST(request: NextRequest): Promise<NextResponse> {
  return handleGoogleAuthStart(request);
}
