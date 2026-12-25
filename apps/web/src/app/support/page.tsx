import { PublicPageView } from "../../components/public-page-view";
import { pageMetadata, publicPage } from "../../lib/public-page/page";

const PATH = "/support";

export const metadata = pageMetadata(PATH);

export default function SupportPage() {
  return <PublicPageView {...publicPage(PATH)} />;
}
