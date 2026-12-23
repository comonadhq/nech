import { shareOpenGraph } from "@nech/contracts";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { DocsNav } from "../../components/docs-nav";
import { DOCS_GROUPS } from "../../components/docs/docs-pages";
import { SiteShell } from "../../components/site-header";

export const metadata: Metadata = {
  openGraph: { ...shareOpenGraph("docs"), url: "./" },
};

const NAV_GROUPS = DOCS_GROUPS.map(({ label, pages }) => ({
  label,
  pages: pages.map(({ href, label: name, icon: Icon }) => ({
    href,
    label: name,
    icon: <Icon aria-hidden="true" className="size-4 shrink-0" />,
  })),
}));

export default function DocsLayout({
  children,
}: {
  readonly children: ReactNode;
}) {
  return (
    <SiteShell>
      <div className="docs-layout">
        <DocsNav groups={NAV_GROUPS} />
        <div className="docs-content">{children}</div>
      </div>
    </SiteShell>
  );
}
