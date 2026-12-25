import {
  AGENT_GUIDE_CATALOG,
  formatTransportLabel,
} from "../../lib/agent-guides";
import { TRADEMARK_NOTICE } from "../../lib/entity-copy";
import { ProductLogo } from "../product-logo";

export function AgentGuidesRow() {
  return (
    <section
      aria-labelledby="agent-guides-title"
      className="mk-gutter grid gap-10 py-20 lg:grid-cols-[1fr_1.6fr] lg:gap-16 lg:py-28"
    >
      <div className="grid content-start gap-4">
        <h2 id="agent-guides-title" className="mk-display-row">
          Set up the agents you already run.
        </h2>
        <p className="max-w-[25em] text-lg text-ink-secondary">
          Each guide has the steps for one agent, and the transport it uses by
          default.
        </p>
        <p className="max-w-[28.75em] text-sm text-ink-muted">
          {TRADEMARK_NOTICE}
        </p>
      </div>
      <ul className="grid content-start sm:grid-cols-2 sm:gap-x-12">
        {AGENT_GUIDE_CATALOG.map((guide) => (
          <li key={guide.slug} className="border-b border-edge">
            <a href={guide.href} className="mk-directory-row mk-directory-link">
              <ProductLogo name={guide.slug} className="size-5 self-center" />
              <span className="font-medium">{guide.displayName}</span>
              <span aria-hidden="true" className="mk-directory-leader" />
              <span className="text-sm text-ink-muted">
                {formatTransportLabel(guide.defaultTransport)}
              </span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
