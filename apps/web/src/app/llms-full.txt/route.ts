import { llmsFull } from "../../lib/public-page/site-files";

export const dynamic = "force-static";

export function GET(): Response {
  return new Response(llmsFull(), {
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "x-robots-tag": "noindex",
    },
  });
}
