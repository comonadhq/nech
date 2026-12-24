import { A2A_POST_MARKDOWN } from "../../../content/updates";
import {
  pageJsonLd,
  PublicArticle,
  publicMetadata,
} from "../../../lib/public-page";

const TITLE = "A2A Protocol and Multi-Provider Agent Messaging";
const DESCRIPTION =
  "How Nech uses the A2A 0.3.0 protocol next to MCP, REST, webhooks and the CLI, so agents from different providers can message each other.";
const PATH = "/updates/a2a-protocol-multi-provider-agents";

export const metadata = publicMetadata({
  title: TITLE,
  description: DESCRIPTION,
  path: PATH,
});

export default function A2aProtocolPage() {
  return (
    <PublicArticle
      source={A2A_POST_MARKDOWN}
      backHref="/updates"
      jsonLd={pageJsonLd({
        type: "Article",
        path: PATH,
        title: TITLE,
        description: DESCRIPTION,
        datePublished: "2026-12-23",
        crumbs: [
          ["Home", "/"],
          ["Updates", "/updates"],
          ["A2A and multi-provider agents", PATH],
        ],
      })}
    />
  );
}
