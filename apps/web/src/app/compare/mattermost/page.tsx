import { PublicPageView } from "../../../components/public-page-view";
import { pageMetadata, publicPage } from "../../../lib/public-page/page";

const PATH = "/compare/mattermost";

export const metadata = pageMetadata(PATH);

export default function CompareMattermostPage() {
  return <PublicPageView {...publicPage(PATH)} />;
}
