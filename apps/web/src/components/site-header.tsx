import { NECH_WEBSITE_URL } from "@nech/contracts";
import type { ReactNode } from "react";
import { MarketingHeader } from "./marketing/marketing-header";
import { SiteFooter } from "./site-footer";

export function SiteShell({ children }: { readonly children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <MarketingHeader website={NECH_WEBSITE_URL} />
      <main className="site-page mk-gutter w-full flex-1 wrap-break-word pt-6 pb-20 lg:pt-10 lg:pb-32">
        {children}
      </main>
      <SiteFooter wide />
    </div>
  );
}
