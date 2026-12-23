import { NECH_BRAND_NAME, NECH_ICON_SVG_PATH } from "@nech/contracts";
import type { ReactNode } from "react";
import { SiteFooter } from "./site-footer";

export function SiteHeader() {
  return (
    <header className="site-header">
      <nav aria-label="Main navigation">
        <a className="wordmark" href="/">
          <img
            src={NECH_ICON_SVG_PATH}
            alt=""
            width={24}
            height={24}
            className="brand-mark"
            aria-hidden="true"
          />
          <span>{NECH_BRAND_NAME}</span>
        </a>
        <a href="/docs">Docs</a>
        <a href="/status">Status</a>
      </nav>
    </header>
  );
}

export function SiteShell({ children }: { readonly children: ReactNode }) {
  return (
    <div className="site-shell">
      <SiteHeader />
      <main>{children}</main>
      <SiteFooter />
    </div>
  );
}
