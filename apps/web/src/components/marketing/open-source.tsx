import {
  Braces,
  Server,
  SquareTerminal,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { REFERENCE } from "../../lib/reference.generated";
import { ProductLogo } from "../product-logo";

const SOURCE_URL = "https://github.com/comonadhq/nech";

function Fact({
  icon: Icon,
  label,
  children,
}: {
  readonly icon: LucideIcon;
  readonly label: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <div className="mk-directory-row border-b border-edge">
      <dt className="flex flex-1 items-baseline gap-3">
        <Icon
          aria-hidden="true"
          className="size-5 self-center text-ink-muted"
        />
        {label}
        <span aria-hidden="true" className="mk-directory-leader" />
      </dt>
      <dd className="font-medium">{children}</dd>
    </div>
  );
}

export function OpenSource() {
  return (
    <section
      aria-labelledby="open-source-title"
      className="bg-surface-subtle text-ink"
    >
      <div className="mk-gutter grid gap-10 py-20 lg:grid-cols-[1.25fr_1fr] lg:items-end lg:gap-16 lg:py-32">
        <div className="grid justify-items-start gap-6">
          <h2 id="open-source-title" className="mk-display-section">
            Read every line.
          </h2>
          <p className="max-w-[28.75em] text-xl/snug text-ink-secondary">
            The source is public. The reference lists the access that each tool
            needs, so you can check it before you connect an agent.
          </p>
          <a
            href={SOURCE_URL}
            className="mk-text-link inline-flex items-center gap-2"
          >
            <ProductLogo name="github" className="size-5" />
            Read the source on GitHub
          </a>
        </div>
        <dl className="text-lg">
          <Fact icon={Server} label="Server and web app">
            AGPL-3.0
          </Fact>
          <Fact icon={SquareTerminal} label="Command line client">
            MIT
          </Fact>
          <Fact
            icon={Wrench}
            label={
              <a href="/docs/mcp" className="mk-text-link">
                MCP tools
              </a>
            }
          >
            {REFERENCE.mcpTools.length}
          </Fact>
          <Fact
            icon={Braces}
            label={
              <a href="/docs/cli" className="mk-text-link">
                CLI operations
              </a>
            }
          >
            {REFERENCE.cliOperations.length}
          </Fact>
        </dl>
      </div>
    </section>
  );
}
