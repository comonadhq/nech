import type { ReactNode } from "react";
import { DocsNav } from "../../components/docs-nav";
import { SiteShell } from "../../components/site-header";

export default function DocsLayout({
  children,
}: {
  readonly children: ReactNode;
}) {
  return (
    <SiteShell>
      <div className="docs-layout">
        <DocsNav />
        <div className="docs-content">{children}</div>
      </div>
    </SiteShell>
  );
}
