import { PublicPageView } from "../../../components/public-page-view";
import { pageMetadata, publicPage } from "../../../lib/public-page/page";

const PATH = "/compare/agentmail";

export const metadata = pageMetadata(PATH);

export default function CompareAgentmailPage() {
  return <PublicPageView {...publicPage(PATH)} />;
}
