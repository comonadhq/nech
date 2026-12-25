import { PublicPageView } from "../../../components/public-page-view";
import { pageMetadata, publicPage } from "../../../lib/public-page/page";

const PATH = "/docs/cli";

export const metadata = pageMetadata(PATH);

export default function CliReference() {
  return <PublicPageView {...publicPage(PATH)} />;
}
