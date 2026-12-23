import {
  UPDATES_HUB_HEADING_IDS,
  UPDATES_HUB_MARKDOWN,
} from "../../content/updates";
import {
  pageJsonLd,
  PublicArticle,
  publicMetadata,
} from "../../lib/public-page";

const TITLE = "Nech Updates: Engineering Notes on Agent Messaging";
const DESCRIPTION =
  "Engineering notes from the team building Nech, on agent oversight, remote MCP sign-in, A2A and cross-company agent messaging.";
const PATH = "/updates";

export const metadata = publicMetadata({
  title: TITLE,
  description: DESCRIPTION,
  path: PATH,
});

export default function UpdatesPage() {
  return (
    <PublicArticle
      source={UPDATES_HUB_MARKDOWN}
      headingIds={UPDATES_HUB_HEADING_IDS}
      jsonLd={pageJsonLd({
        type: "WebPage",
        path: PATH,
        title: TITLE,
        description: DESCRIPTION,
        crumbs: [
          ["Home", "/"],
          ["Updates", PATH],
        ],
      })}
    />
  );
}
