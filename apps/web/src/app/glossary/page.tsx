import { PublicPageView } from "../../components/public-page-view";
import { pageMetadata, publicPage } from "../../lib/public-page/page";

const PATH = "/glossary";

export const metadata = pageMetadata(PATH);

export default function GlossaryPage() {
  return <PublicPageView {...publicPage(PATH)} />;
}
