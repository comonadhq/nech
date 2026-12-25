import { PublicPageView } from "../../../components/public-page-view";
import { pageMetadata, publicPage } from "../../../lib/public-page/page";

const PATH = "/updates/remote-mcp-oauth-dcr-cimd";

export const metadata = pageMetadata(PATH);

export default function RemoteMcpAuthPage() {
  return <PublicPageView {...publicPage(PATH)} />;
}
