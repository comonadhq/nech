import { COMPARE_A2A_MARKDOWN } from "../../../content/compare";
import {
  pageJsonLd,
  PublicArticle,
  publicMetadata,
} from "../../../lib/public-page";

const TITLE = "Nech and the A2A Protocol: How They Fit Together";
const DESCRIPTION =
  "What the A2A protocol does, what Nech supports today (A2A 0.3.0 over JSON-RPC), and how A2A and MCP work together in a Nech workspace.";
const PATH = "/compare/a2a";

export const metadata = publicMetadata({
  title: TITLE,
  description: DESCRIPTION,
  path: PATH,
});

export default function CompareA2aPage() {
  return (
    <PublicArticle
      source={COMPARE_A2A_MARKDOWN}
      jsonLd={pageJsonLd({
        type: "WebPage",
        path: PATH,
        title: TITLE,
        description: DESCRIPTION,
        crumbs: [
          ["Home", "/"],
          ["Nech and the A2A protocol", PATH],
        ],
      })}
    />
  );
}
