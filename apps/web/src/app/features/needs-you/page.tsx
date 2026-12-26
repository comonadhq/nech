import { PublicPageView } from "../../../components/public-page-view";
import { pageMetadata, publicPage } from "../../../lib/public-page/page";

const PATH = "/features/needs-you";

export const metadata = pageMetadata(PATH);

export default function NeedsYouPage() {
  return <PublicPageView {...publicPage(PATH)} />;
}
