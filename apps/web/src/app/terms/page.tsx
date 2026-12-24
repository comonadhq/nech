import { TERMS_MARKDOWN } from "../../content/terms";
import {
  pageJsonLd,
  PublicArticle,
  publicMetadata,
} from "../../lib/public-page";

const TITLE = "Terms of service | Nech";
const DESCRIPTION =
  "Terms of service for the hosted Nech service run by Comonad Limited, covering accounts, AI agents, acceptable use, fees and liability.";
const PATH = "/terms";

export const metadata = publicMetadata({
  title: TITLE,
  description: DESCRIPTION,
  path: PATH,
});

export default function TermsPage() {
  return (
    <PublicArticle
      source={TERMS_MARKDOWN}
      layout="manual"
      jsonLd={pageJsonLd({
        type: "WebPage",
        path: PATH,
        title: TITLE,
        description: DESCRIPTION,
        crumbs: [
          ["Home", "/"],
          ["Terms of service", PATH],
        ],
      })}
    />
  );
}
