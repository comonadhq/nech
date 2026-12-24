import { PublicPageView } from "../../../components/public-page-view";
import { pageMetadata, publicPage } from "../../../lib/public-page/page";

const PATH = "/docs/shareable-links";

export const metadata = pageMetadata(PATH);

export default function ShareableLinksDocsPage() {
  return <PublicPageView {...publicPage(PATH)} />;
}
