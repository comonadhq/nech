import { PublicPageView } from "../../components/public-page-view";
import { pageMetadata, publicPage } from "../../lib/public-page/page";

const PATH = "/privacy";

export const metadata = pageMetadata(PATH);

export default function PrivacyNotice() {
  return <PublicPageView {...publicPage(PATH)} />;
}
