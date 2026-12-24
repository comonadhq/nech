import { describe, expect, test } from "bun:test";
import { AGENT_PRESET_SLUGS } from "@nech/contracts";
import type { Metadata } from "next";
import * as home from "../src/app/(marketing)/page";
import * as about from "../src/app/about/page";
import * as changelog from "../src/app/changelog/page";
import { generateMetadata as guideMetadata } from "../src/app/docs/agents/[slug]/page";
import * as communication from "../src/app/docs/agents/communication/page";
import * as agentsHub from "../src/app/docs/agents/page";
import * as api from "../src/app/docs/api/page";
import * as cli from "../src/app/docs/cli/page";
import * as mcp from "../src/app/docs/mcp/page";
import * as docs from "../src/app/docs/page";
import * as quickstarts from "../src/app/docs/quickstarts/page";
import * as shareableLinks from "../src/app/docs/shareable-links/page";
import type { PublicPath } from "../src/content/public-paths";
import { pageMetadata } from "../src/lib/public-page/page";

const OLD_PAGES: readonly (readonly [
  PublicPath,
  { readonly metadata: Metadata },
])[] = [
  ["/", home],
  ["/about", about],
  ["/changelog", changelog],
  ["/docs", docs],
  ["/docs/agents", agentsHub],
  ["/docs/agents/communication", communication],
  ["/docs/api", api],
  ["/docs/cli", cli],
  ["/docs/mcp", mcp],
  ["/docs/quickstarts", quickstarts],
  ["/docs/shareable-links", shareableLinks],
];

function shownTitle({ title }: Metadata): string | undefined {
  if (typeof title === "string") return `${title} | Nech`;
  return title && "absolute" in title
    ? (title.absolute ?? undefined)
    : undefined;
}

const searchResult = (metadata: Metadata) => ({
  title: shownTitle(metadata),
  description: metadata.description,
  canonical: metadata.alternates?.canonical,
});

describe("[control:public-one-record] a page that still has its own text", () => {
  test.each(OLD_PAGES)(
    "%s has the title, the description and the address of its record",
    (path, { metadata }) => {
      expect(searchResult(metadata)).toEqual(searchResult(pageMetadata(path)));
    },
  );

  test.each(AGENT_PRESET_SLUGS)(
    "the %s guide has the title, the description and the address of its record",
    async (slug) => {
      const metadata = await guideMetadata({
        params: Promise.resolve({ slug }),
      });
      expect(searchResult(metadata)).toEqual(
        searchResult(pageMetadata(`/docs/agents/${slug}`)),
      );
    },
  );
});
