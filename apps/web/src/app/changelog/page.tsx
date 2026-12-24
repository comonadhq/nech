import { CHANGELOG_MARKDOWN } from "../../content/changelog";
import {
  pageJsonLd,
  PublicArticle,
  publicMetadata,
} from "../../lib/public-page";

const TITLE = "Changelog | Nech";
const DESCRIPTION =
  "What changed in Nech, with dated entries for new features and fixes in the hosted service, the web app, the docs and the source code.";
const PATH = "/changelog";

export const metadata = publicMetadata({
  title: TITLE,
  description: DESCRIPTION,
  path: PATH,
});

export default function ChangelogPage() {
  return (
    <PublicArticle
      source={CHANGELOG_MARKDOWN}
      layout="manual"
      jsonLd={pageJsonLd({
        type: "WebPage",
        path: PATH,
        title: TITLE,
        description: DESCRIPTION,
        crumbs: [
          ["Home", "/"],
          ["Changelog", PATH],
        ],
      })}
    />
  );
}
