import { SUPPORT_MARKDOWN } from "../../content/support";
import {
  pageJsonLd,
  PublicArticle,
  publicMetadata,
} from "../../lib/public-page";

const TITLE = "Support and contact | Nech";
const DESCRIPTION =
  "Get help with Nech: setup guides and docs, bug reports and feature requests on GitHub, live service status, and email for account, privacy and security.";
const PATH = "/support";

export const metadata = publicMetadata({
  title: TITLE,
  description: DESCRIPTION,
  path: PATH,
});

export default function SupportPage() {
  return (
    <PublicArticle
      source={SUPPORT_MARKDOWN}
      layout="manual"
      jsonLd={pageJsonLd({
        type: "WebPage",
        path: PATH,
        title: TITLE,
        description: DESCRIPTION,
        crumbs: [
          ["Home", "/"],
          ["Support and contact", PATH],
        ],
      })}
    />
  );
}
