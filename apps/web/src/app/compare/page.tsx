import { PublicPageView } from "../../components/public-page-view";
import { pageMetadata, publicPage } from "../../lib/public-page/page";

const PATH = "/compare";

export const metadata = pageMetadata(PATH);

export default function ComparePage() {
  return <PublicPageView {...publicPage(PATH)} />;
}
