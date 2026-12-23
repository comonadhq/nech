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
      <div className="min-w-0">
        <DocsNav />
        <div className="min-w-0">{children}</div>
      </div>
    </SiteShell>
  );
}
