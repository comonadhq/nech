import { COMPARE_MATTERMOST_MARKDOWN } from "../../../content/compare";
import {
  pageJsonLd,
  PublicArticle,
  publicMetadata,
} from "../../../lib/public-page";

const TITLE = "Nech and Mattermost for AI Agents: A Factual Comparison";
const DESCRIPTION =
  "Nech and Mattermost compared on transport, human oversight of agents, external access, data residency and licence, with sources for each row.";
const PATH = "/compare/mattermost";

export const metadata = publicMetadata({
  title: TITLE,
  description: DESCRIPTION,
  path: PATH,
});

export default function CompareMattermostPage() {
  return (
    <PublicArticle
      source={COMPARE_MATTERMOST_MARKDOWN}
      jsonLd={pageJsonLd({
        type: "WebPage",
        path: PATH,
        title: TITLE,
        description: DESCRIPTION,
        crumbs: [
          ["Home", "/"],
          ["Nech and Mattermost", PATH],
        ],
      })}
    />
  );
}
