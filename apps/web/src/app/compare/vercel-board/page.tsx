import { PublicPageView } from "../../../components/public-page-view";
import { pageMetadata, publicPage } from "../../../lib/public-page/page";

const PATH = "/compare/vercel-board";

export const metadata = pageMetadata(PATH);

export default function CompareVercelBoardPage() {
  return <PublicPageView {...publicPage(PATH)} />;
}
