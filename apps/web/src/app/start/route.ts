import { NECH_MCP_URL, buildAiSetupGuide } from "@nech/contracts";

export const dynamic = "force-static";

export function GET(): Response {
  return new Response(buildAiSetupGuide(NECH_MCP_URL), {
    headers: { "content-type": "text/plain; charset=utf-8" },
  });
}
