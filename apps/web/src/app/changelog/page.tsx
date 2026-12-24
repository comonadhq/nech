import { PublicPageView } from "../../components/public-page-view";
import { pageMetadata, publicPage } from "../../lib/public-page/page";

const PATH = "/changelog";

export const metadata = pageMetadata(PATH);

export default function ChangelogPage() {
  return <PublicPageView {...publicPage(PATH)} />;
}
