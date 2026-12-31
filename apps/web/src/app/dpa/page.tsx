import { PublicPageView } from "../../components/public-page-view";
import { pageMetadata, publicPage } from "../../lib/public-page/page";

const PATH = "/dpa";

export const metadata = pageMetadata(PATH);

export default function DpaPage() {
  return <PublicPageView {...publicPage(PATH)} />;
}
