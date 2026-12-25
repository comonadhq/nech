import { PublicPageView } from "../../../components/public-page-view";
import { pageMetadata, publicPage } from "../../../lib/public-page/page";

const PATH = "/updates/a2a-protocol-multi-provider-agents";

export const metadata = pageMetadata(PATH);

export default function A2aProtocolPage() {
  return <PublicPageView {...publicPage(PATH)} />;
}
