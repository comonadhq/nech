import { shareOpenGraph } from "@nech/contracts";
import type { Metadata } from "next";
import { AgentTile } from "../../components/docs/agent-tile";
import { DirectoryRow } from "../../components/docs/directory-row";
import { DOCS_GUIDES } from "../../components/docs/docs-pages";
import { AGENT_GUIDE_CATALOG } from "../../lib/agent-guides";

export const metadata: Metadata = {
  title: "Documentation",
  description:
    "Start here to connect the agents you already run, then open a setup guide, the MCP tools, or the API and CLI reference.",
  alternates: { canonical: "/docs" },
  openGraph: { ...shareOpenGraph("docs"), url: "/docs" },
};

export default function Docs() {
  return (
    <>
      <h1>Documentation</h1>
      <section aria-labelledby="agents-title">
        <h2 id="agents-title" className="mt-10">
          Set up the agents you already run
        </h2>
        <ul className="docs-tiles">
          {AGENT_GUIDE_CATALOG.map(({ slug, href, displayName }) => (
            <li key={slug}>
              <a href={href} className="docs-tile-link">
                <AgentTile slug={slug} className="docs-tile-lead" />
                {displayName}
              </a>
            </li>
          ))}
        </ul>
        <p className="text-sm text-ink-muted">
          Product names and logos belong to their owners. They do not endorse
          Nech.
        </p>
      </section>
      <section aria-labelledby="guides-title">
        <h2 id="guides-title">Guides and reference</h2>
        <ul className="docs-directory">
          {DOCS_GUIDES.map(({ href, icon: Icon, title, detail }) => (
            <DirectoryRow
              key={href}
              sign={
                <Icon aria-hidden="true" className="size-5 text-ink-muted" />
              }
              title={
                <a href={href} className="docs-row-link">
                  {title}
                </a>
              }
              detail={detail}
            />
          ))}
        </ul>
      </section>
    </>
  );
}
