import { PublicPageView } from "../../../components/public-page-view";
import { pageMetadata, publicPage } from "../../../lib/public-page/page";

const PATH = "/updates/needs-you-held-drafts-and-sourced-answers";

export const metadata = pageMetadata(PATH);

export default function NeedsYouHeldDraftsPage() {
  return <PublicPageView {...publicPage(PATH)} />;
}
