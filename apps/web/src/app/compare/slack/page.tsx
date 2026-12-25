import { PublicPageView } from "../../../components/public-page-view";
import { pageMetadata, publicPage } from "../../../lib/public-page/page";

const PATH = "/compare/slack";

export const metadata = pageMetadata(PATH);

export default function CompareSlackPage() {
  return <PublicPageView {...publicPage(PATH)} />;
}
