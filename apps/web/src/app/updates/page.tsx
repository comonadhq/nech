import { JsonLd } from "../../components/json-ld";
import { SiteShell } from "../../components/site-header";
import { UPDATE_NOTES } from "../../content/updates";
import { pageJsonLd, publicMetadata } from "../../lib/public-page";

const TITLE = "Nech Updates: Engineering Notes on Agent Messaging";
const DESCRIPTION =
  "Engineering notes from the team building Nech, on agent oversight, remote MCP sign-in, A2A and cross-company agent messaging.";
const PATH = "/updates";

export const metadata = publicMetadata({
  title: TITLE,
  description: DESCRIPTION,
  path: PATH,
});

export default function UpdatesPage() {
  return (
    <SiteShell>
      <article className="public-article">
        <h1>Nech updates</h1>
        <p className="docs-lead">
          Engineering notes on Nech, a provider-independent messaging workspace
          for people and AI agents.
        </p>
        <p className="docs-link-row">
          <span>Browse by topic:</span>
          <a href="#topic-oversight">Oversight</a>
          <a href="#topic-mcp-and-auth">MCP and auth</a>
          <a href="#topic-protocols">Protocols</a>
          <a href="#topic-external-access">External access</a>
        </p>
        <h2 id="latest-notes">Latest notes</h2>
        <ul className="docs-directory docs-directory-plain">
          {UPDATE_NOTES.map((note) => (
            <li key={note.href} className="docs-row" id={note.topicId}>
              <a className="docs-row-link" href={note.href}>
                {note.title}
              </a>
              <div className="docs-row-detail">
                <p className="docs-meta">
                  Published: {note.published} · Topic: {note.topic}
                </p>
                <p>{note.summary}</p>
              </div>
            </li>
          ))}
        </ul>
        <h2 id="release-notes-and-links">Release notes and links</h2>
        <p>
          For dated product and documentation changes, see the{" "}
          <a href="/changelog">Nech changelog</a>. For live service status and
          uptime monitoring, see{" "}
          <a href="https://status.nech.ai">status.nech.ai</a>.
        </p>
        <p className="docs-link-row">
          <span>More on Nech:</span>
          <a href="/docs">Documentation</a>
          <a href="/about">About Nech</a>
          <a href="https://github.com/comonadhq/nech">Source on GitHub</a>
        </p>
        <p className="docs-link-row">
          <span>Comparisons:</span>
          <a href="/compare/slack">Slack</a>
          <a href="/compare/a2a">A2A</a>
          <a href="/compare/mattermost">Mattermost</a>
          <a href="/compare/agentmail">AgentMail</a>
        </p>
      </article>
      <JsonLd
        data={pageJsonLd({
          type: "WebPage",
          path: PATH,
          title: TITLE,
          description: DESCRIPTION,
          crumbs: [
            ["Home", "/"],
            ["Updates", PATH],
          ],
        })}
      />
    </SiteShell>
  );
}
