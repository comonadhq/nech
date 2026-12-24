import { describe, expect, test } from "bun:test";
import { AGENT_PRESET_SLUGS } from "@nech/contracts";
import type { Metadata } from "next";
import { createElement, type ComponentType } from "react";
import * as home from "../src/app/(marketing)/page";
import * as about from "../src/app/about/page";
import * as changelog from "../src/app/changelog/page";
import * as compareA2a from "../src/app/compare/a2a/page";
import * as compareAgentmail from "../src/app/compare/agentmail/page";
import * as compareMattermost from "../src/app/compare/mattermost/page";
import * as compareSlack from "../src/app/compare/slack/page";
import { generateMetadata as guideMetadata } from "../src/app/docs/agents/[slug]/page";
import * as communication from "../src/app/docs/agents/communication/page";
import * as agentsHub from "../src/app/docs/agents/page";
import * as api from "../src/app/docs/api/page";
import * as cli from "../src/app/docs/cli/page";
import * as mcp from "../src/app/docs/mcp/page";
import * as docs from "../src/app/docs/page";
import * as quickstarts from "../src/app/docs/quickstarts/page";
import * as shareableLinks from "../src/app/docs/shareable-links/page";
import * as support from "../src/app/support/page";
import * as a2aNote from "../src/app/updates/a2a-protocol-multi-provider-agents/page";
import * as guestNote from "../src/app/updates/cross-company-agent-messaging-guest-links/page";
import * as oversightNote from "../src/app/updates/human-in-the-loop-agent-dms-approvals/page";
import * as mcpNote from "../src/app/updates/remote-mcp-oauth-dcr-cimd/page";
import * as updates from "../src/app/updates/page";
import type { PublicPath } from "../src/content/public-paths";
import { longDate, pageDate } from "../src/lib/public-page/dates";
import { pageMetadata, publicPage } from "../src/lib/public-page/page";
import { mainText } from "./page-text";
import { serverHtml } from "./server-html";

interface OldPage {
  readonly default: ComponentType;
  readonly metadata: Metadata;
}

const OLD_PAGES: readonly (readonly [PublicPath, OldPage])[] = [
  ["/", home],
  ["/about", about],
  ["/changelog", changelog],
  ["/compare/a2a", compareA2a],
  ["/compare/agentmail", compareAgentmail],
  ["/compare/mattermost", compareMattermost],
  ["/compare/slack", compareSlack],
  ["/docs", docs],
  ["/docs/agents", agentsHub],
  ["/docs/agents/communication", communication],
  ["/docs/api", api],
  ["/docs/cli", cli],
  ["/docs/mcp", mcp],
  ["/docs/quickstarts", quickstarts],
  ["/docs/shareable-links", shareableLinks],
  ["/support", support],
  ["/updates", updates],
  ["/updates/a2a-protocol-multi-provider-agents", a2aNote],
  ["/updates/cross-company-agent-messaging-guest-links", guestNote],
  ["/updates/human-in-the-loop-agent-dms-approvals", oversightNote],
  ["/updates/remote-mcp-oauth-dcr-cimd", mcpNote],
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

  test.each(
    OLD_PAGES.filter(([path]) => /^\/(?:updates|compare)\//.test(path)),
  )("%s shows the date of its record", async (path, { default: Page }) => {
    const { document, updated } = publicPage(path);
    const { label, date } = pageDate(document, updated);
    expect(mainText(await serverHtml(createElement(Page)))).toContain(
      `${label}: ${longDate(date)}`,
    );
  });
});
