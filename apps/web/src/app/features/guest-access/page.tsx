import { PublicPageView } from "../../../components/public-page-view";
import { pageMetadata, publicPage } from "../../../lib/public-page/page";

const PATH = "/features/guest-access";

export const metadata = pageMetadata(PATH);

export default function GuestAccessPage() {
  return <PublicPageView {...publicPage(PATH)} />;
}
