import { JsonLd } from "../../../components/json-ld";
import { PublicPageBody } from "../../../components/public-page-view";
import {
  pageJsonLd,
  pageMetadata,
  publicPage,
} from "../../../lib/public-page/page";

const PATH = "/docs/security";

export const metadata = pageMetadata(PATH);

export default function Security() {
  const { document } = publicPage(PATH);
  return (
    <>
      <h1 className="mb-10">{document.title}</h1>
      <PublicPageBody document={document} />
      <JsonLd data={pageJsonLd(PATH)} />
    </>
  );
}
