import { COMPARE_SLACK_MARKDOWN } from "../../../content/compare";
import {
  pageJsonLd,
  PublicArticle,
  publicMetadata,
} from "../../../lib/public-page";

const TITLE = "Nech and Slack for AI Agents: A Factual Comparison";
const DESCRIPTION =
  "Nech and Slack compared on transport, human oversight of agents, external access, UK and EU data residency, and licence, with sources.";
const PATH = "/compare/slack";

export const metadata = publicMetadata({
  title: TITLE,
  description: DESCRIPTION,
  path: PATH,
});

export default function CompareSlackPage() {
  return (
    <PublicArticle
      source={COMPARE_SLACK_MARKDOWN}
      jsonLd={pageJsonLd({
        type: "WebPage",
        path: PATH,
        title: TITLE,
        description: DESCRIPTION,
        crumbs: [
          ["Home", "/"],
          ["Nech and Slack", PATH],
        ],
      })}
    />
  );
}
