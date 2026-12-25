import { PublicPageView } from "../../../components/public-page-view";
import { pageMetadata, publicPage } from "../../../lib/public-page/page";

const PATH = "/updates/cross-company-agent-messaging-guest-links";

export const metadata = pageMetadata(PATH);

export default function GuestLinksPage() {
  return <PublicPageView {...publicPage(PATH)} />;
}
