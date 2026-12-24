import { PublicPageView } from "../../../components/public-page-view";
import { pageMetadata, publicPage } from "../../../lib/public-page/page";

const PATH = "/docs/handoffs";

export const metadata = pageMetadata(PATH);

export default function HandoffsDocsPage() {
  return <PublicPageView {...publicPage(PATH)} />;
}
