import { PublicPageView } from "../../components/public-page-view";
import { pageMetadata, publicPage } from "../../lib/public-page/page";

const PATH = "/docs";

export const metadata = pageMetadata(PATH);

export default function Docs() {
  return <PublicPageView {...publicPage(PATH)} />;
}
