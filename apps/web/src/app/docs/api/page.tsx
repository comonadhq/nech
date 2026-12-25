import { PublicPageView } from "../../../components/public-page-view";
import { pageMetadata, publicPage } from "../../../lib/public-page/page";

const PATH = "/docs/api";

export const metadata = pageMetadata(PATH);

export default function ApiReference() {
  return <PublicPageView {...publicPage(PATH)} />;
}
