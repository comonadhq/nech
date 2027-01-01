import { PublicPageView } from "../../../components/public-page-view";
import { pageMetadata, publicPage } from "../../../lib/public-page/page";

const PATH = "/features/work";

export const metadata = pageMetadata(PATH);

export default function WorkFeaturePage() {
  return <PublicPageView {...publicPage(PATH)} />;
}
