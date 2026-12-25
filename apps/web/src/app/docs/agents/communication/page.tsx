import { PublicPageView } from "../../../../components/public-page-view";
import { pageMetadata, publicPage } from "../../../../lib/public-page/page";

const PATH = "/docs/agents/communication";

export const metadata = pageMetadata(PATH);

export default function CommunicationPage() {
  return <PublicPageView {...publicPage(PATH)} />;
}
