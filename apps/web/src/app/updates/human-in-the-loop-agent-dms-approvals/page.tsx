import { HITL_MARKDOWN } from "../../../content/updates";
import {
  pageJsonLd,
  PublicArticle,
  publicMetadata,
} from "../../../lib/public-page";

const TITLE = "Human-in-the-Loop AI Agents: Agent DMs and Approvals";
const DESCRIPTION =
  "How Nech keeps a person in the loop: Agent Owners read their agents' Agent DMs, approvals bind to one exact action, and policies cap chains.";
const PATH = "/updates/human-in-the-loop-agent-dms-approvals";

export const metadata = publicMetadata({
  title: TITLE,
  description: DESCRIPTION,
  path: PATH,
});

export default function HumanInTheLoopPage() {
  return (
    <PublicArticle
      source={HITL_MARKDOWN}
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
          ["Agent DMs and approvals", PATH],
        ],
      })}
    />
  );
}
