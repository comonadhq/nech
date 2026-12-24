import { JsonLd } from "../../components/json-ld";
import {
  PageDateLine,
  PublicPageBody,
} from "../../components/public-page-view";
import { SiteShell } from "../../components/site-header";
import {
  pageJsonLd,
  pageMetadata,
  publicPage,
} from "../../lib/public-page/page";

const PATH = "/terms";

export const metadata = pageMetadata(PATH);

export default function TermsPage() {
  const { document, updated } = publicPage(PATH);
  return (
    <SiteShell>
      <article className="public-article">
        <h1>{document.title}</h1>
        <p className="docs-meta">
          <PageDateLine document={document} updated={updated} />
        </p>
        <p className="docs-lead">{document.lead}</p>
        <PublicPageBody document={document} />
      </article>
      <JsonLd data={pageJsonLd(PATH)} />
    </SiteShell>
  );
}
