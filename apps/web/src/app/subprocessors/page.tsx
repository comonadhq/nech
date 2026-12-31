import { PublicPageView } from "../../components/public-page-view";
import { pageMetadata, publicPage } from "../../lib/public-page/page";

const PATH = "/subprocessors";

export const metadata = pageMetadata(PATH);

export default function SubprocessorsPage() {
  return <PublicPageView {...publicPage(PATH)} />;
}
