import { PORTAL_PREVIEWS } from "@nech/contracts";
import type { Metadata } from "next";
import type * as React from "react";
import { BrandLockup } from "../../components/brand-mark";
import { CompanyLegalFooter } from "../../components/company-legal-footer";
import { GuestWebView } from "../../components/guest/guest-web-view";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  ...PORTAL_PREVIEWS.guest,
  robots: { index: false, follow: false },
};

export default function GuestPage(): React.JSX.Element {
  return (
    <div className="flex min-h-screen flex-col has-[>[data-active=true]]:h-(--nech-safe-height) has-[>[data-active=true]]:overflow-hidden">
      <header className="has-[+main[data-active=true]]:hidden border-b border-edge bg-surface">
        <div className="mx-auto max-w-4xl px-4 py-3 sm:px-6">
          <BrandLockup />
        </div>
      </header>
      <GuestWebView />
      <CompanyLegalFooter />
    </div>
  );
}
