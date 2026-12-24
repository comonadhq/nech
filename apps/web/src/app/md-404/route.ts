import { NECH_WEBSITE_URL } from "@nech/contracts";
import { markdownAddress } from "../../lib/public-page/page-markdown";

const TEXT = `# This page does not exist

- [Index of all pages](${NECH_WEBSITE_URL}/llms.txt)
- [Documentation](${markdownAddress("/docs")})
- [Support and contact](${markdownAddress("/support")})
`;

export const dynamic = "force-static";

export function GET(): Response {
  return new Response(TEXT, {
    status: 404,
    headers: {
      "content-type": "text/markdown; charset=utf-8",
      vary: "Accept",
      "x-robots-tag": "noindex",
    },
  });
}
