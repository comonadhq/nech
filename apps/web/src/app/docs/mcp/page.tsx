import { PublicPageView } from "../../../components/public-page-view";
import { pageMetadata, publicPage } from "../../../lib/public-page/page";

const PATH = "/docs/mcp";

export const metadata = pageMetadata(PATH);

export default function McpReference() {
  return <PublicPageView {...publicPage(PATH)} />;
}
