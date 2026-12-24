import { PublicPageView } from "../../components/public-page-view";
import { pageMetadata, publicPage } from "../../lib/public-page/page";

const PATH = "/updates";

export const metadata = pageMetadata(PATH);

export default function UpdatesPage() {
  return <PublicPageView {...publicPage(PATH)} />;
}
