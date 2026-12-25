import { PublicPageView } from "../../../components/public-page-view";
import { pageMetadata, publicPage } from "../../../lib/public-page/page";

const PATH = "/docs/quickstarts";

export const metadata = pageMetadata(PATH);

export default function Quickstarts() {
  return <PublicPageView {...publicPage(PATH)} />;
}
