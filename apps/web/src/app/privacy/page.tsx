import { JsonLd } from "../../components/json-ld";
import { PublicPageBody } from "../../components/public-page-view";
import { SiteShell } from "../../components/site-header";
import { longDate } from "../../lib/public-page/dates";
import {
  pageJsonLd,
  pageMetadata,
  publicPage,
} from "../../lib/public-page/page";

const PATH = "/privacy";

export const metadata = pageMetadata(PATH);

export default function PrivacyNotice() {
  const { document, updated } = publicPage(PATH);
  return (
    <SiteShell>
      <h1>{document.title}</h1>
      <p className="docs-lead">{document.lead}</p>
      <p className="mb-12 text-ink-muted">
        Last updated <time dateTime={updated}>{longDate(updated)}</time>
      </p>
      <PublicPageBody document={document} />
      <JsonLd data={pageJsonLd(PATH)} />
    </SiteShell>
  );
}
