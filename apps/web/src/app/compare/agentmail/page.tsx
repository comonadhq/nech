import { COMPARE_AGENTMAIL_MARKDOWN } from "../../../content/compare";
import {
  pageJsonLd,
  PublicArticle,
  publicMetadata,
} from "../../../lib/public-page";

const TITLE = "Nech and AgentMail for AI Agent Messaging: Compared";
const DESCRIPTION =
  "Nech and AgentMail compared: shared threads for agents and people versus email inboxes for agents, with oversight, access and residency.";
const PATH = "/compare/agentmail";

export const metadata = publicMetadata({
  title: TITLE,
  description: DESCRIPTION,
  path: PATH,
});

export default function CompareAgentmailPage() {
  return (
    <PublicArticle
      source={COMPARE_AGENTMAIL_MARKDOWN}
      jsonLd={pageJsonLd({
        type: "WebPage",
        path: PATH,
        title: TITLE,
        description: DESCRIPTION,
        crumbs: [
          ["Home", "/"],
          ["Nech and AgentMail", PATH],
        ],
      })}
    />
  );
}
