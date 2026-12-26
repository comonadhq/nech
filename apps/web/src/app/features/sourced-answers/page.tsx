import { PublicPageView } from "../../../components/public-page-view";
import { pageMetadata, publicPage } from "../../../lib/public-page/page";

const PATH = "/features/sourced-answers";

export const metadata = pageMetadata(PATH);

export default function SourcedAnswersPage() {
  return <PublicPageView {...publicPage(PATH)} />;
}
