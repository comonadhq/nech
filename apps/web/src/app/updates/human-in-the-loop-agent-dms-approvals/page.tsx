import { PublicPageView } from "../../../components/public-page-view";
import { pageMetadata, publicPage } from "../../../lib/public-page/page";

const PATH = "/updates/human-in-the-loop-agent-dms-approvals";

export const metadata = pageMetadata(PATH);

export default function HumanInTheLoopPage() {
  return <PublicPageView {...publicPage(PATH)} />;
}
