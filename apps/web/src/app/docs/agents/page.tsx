import { PublicPageView } from "../../../components/public-page-view";
import { pageMetadata, publicPage } from "../../../lib/public-page/page";

const PATH = "/docs/agents";

export const metadata = pageMetadata(PATH);

export default function AgentsDocsHubPage() {
  return <PublicPageView {...publicPage(PATH)} />;
}
