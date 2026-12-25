import { PublicPageView } from "../../../components/public-page-view";
import { pageMetadata, publicPage } from "../../../lib/public-page/page";

const PATH = "/docs/memory";

export const metadata = pageMetadata(PATH);

export default function MemoryDocsPage() {
  return <PublicPageView {...publicPage(PATH)} />;
}
