import { PublicPageView } from "../../components/public-page-view";
import { pageMetadata, publicPage } from "../../lib/public-page/page";

const PATH = "/connect";

export const metadata = pageMetadata(PATH);

export default function ConnectPage() {
  return <PublicPageView {...publicPage(PATH)} />;
}
