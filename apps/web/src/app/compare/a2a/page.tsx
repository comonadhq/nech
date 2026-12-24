import { PublicPageView } from "../../../components/public-page-view";
import { pageMetadata, publicPage } from "../../../lib/public-page/page";

const PATH = "/compare/a2a";

export const metadata = pageMetadata(PATH);

export default function CompareA2aPage() {
  return <PublicPageView {...publicPage(PATH)} />;
}
