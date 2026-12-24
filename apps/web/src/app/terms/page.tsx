import { PublicPageView } from "../../components/public-page-view";
import { pageMetadata, publicPage } from "../../lib/public-page/page";

const PATH = "/terms";

export const metadata = pageMetadata(PATH);

export default function TermsPage() {
  return <PublicPageView {...publicPage(PATH)} />;
}
