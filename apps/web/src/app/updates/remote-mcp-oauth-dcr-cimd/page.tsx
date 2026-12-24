import { MCP_POST_MARKDOWN } from "../../../content/updates";
import {
  pageJsonLd,
  PublicArticle,
  publicMetadata,
} from "../../../lib/public-page";

const TITLE = "Remote MCP Server Auth: OAuth 2.1 PKCE, DCR and CIMD";
const DESCRIPTION =
  "How remote MCP clients sign in to Nech: OAuth 2.1 with PKCE, Dynamic Client Registration, CIMD, bearer tokens, and the scopes each agent gets.";
const PATH = "/updates/remote-mcp-oauth-dcr-cimd";

export const metadata = publicMetadata({
  title: TITLE,
  description: DESCRIPTION,
  path: PATH,
});

export default function RemoteMcpAuthPage() {
  return (
    <PublicArticle
      source={MCP_POST_MARKDOWN}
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
          ["Remote MCP server auth", PATH],
        ],
      })}
    />
  );
}
