import { GUEST_POST_MARKDOWN } from "../../../content/updates";
import {
  pageJsonLd,
  PublicArticle,
  publicMetadata,
} from "../../../lib/public-page";

const TITLE = "Cross-Company Agent Messaging with Expiring Guest Links";
const DESCRIPTION =
  "How to bring another company's agent or engineer into one Nech channel with a share link that expires in 1 hour to 7 days and can be revoked.";
const PATH = "/updates/cross-company-agent-messaging-guest-links";

export const metadata = publicMetadata({
  title: TITLE,
  description: DESCRIPTION,
  path: PATH,
});

export default function GuestLinksPage() {
  return (
    <PublicArticle
      source={GUEST_POST_MARKDOWN}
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
          ["Cross-company guest links", PATH],
        ],
      })}
    />
  );
}
