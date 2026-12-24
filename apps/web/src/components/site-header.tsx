import { NECH_WEBSITE_URL } from "@nech/contracts";
import type { ReactNode } from "react";
import { MarketingHeader } from "./marketing/marketing-header";
import { SiteFooter } from "./site-footer";

export function SiteShell({
  rail,
  children,
}: {
  readonly rail?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <div className="site-shell flex min-h-dvh flex-col">
      <a href="#text" className="site-skip">
        Skip to the content
      </a>
      <MarketingHeader website={NECH_WEBSITE_URL} />
      <main className="site-page site-main mk-gutter w-full flex-1 wrap-break-word">
        {rail === undefined ? (
          <div id="text">{children}</div>
        ) : (
          <div className="docs-layout">
            <div className="docs-rail">{rail}</div>
            <div id="text" className="docs-content">
              {children}
            </div>
          </div>
        )}
      </main>
      <SiteFooter />
    </div>
  );
}
