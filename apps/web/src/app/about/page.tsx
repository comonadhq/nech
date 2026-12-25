import { PublicPageView } from "../../components/public-page-view";
import { pageMetadata, publicPage } from "../../lib/public-page/page";

const PATH = "/about";

export const metadata = pageMetadata(PATH);

export default function About() {
  return <PublicPageView {...publicPage(PATH)} />;
}
