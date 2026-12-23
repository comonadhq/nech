import { NECH_WEBSITE_URL } from "@nech/contracts";
import type { Metadata } from "next";
import { Suspense } from "react";
import { MarketingHeader } from "../../../../components/marketing/marketing-header";
import {
  WaitlistConfirm,
  type GuideLink,
} from "../../../../components/marketing/waitlist-confirm";
import { SiteFooter } from "../../../../components/site-footer";
import { AGENT_GUIDE_CATALOG } from "../../../../lib/agent-guides";

export const metadata: Metadata = {
  title: "Confirm your address",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

const GUIDES: readonly GuideLink[] = AGENT_GUIDE_CATALOG.map(
  ({ slug, displayName, href }) => ({ slug, name: displayName, href }),
);

export default function ConfirmWaitlistPage() {
  return (
    <>
      <MarketingHeader website={NECH_WEBSITE_URL} />
      <main className="mk-gutter grid min-h-[60vh] content-center justify-items-start gap-6 py-16">
        <Suspense>
          <WaitlistConfirm guides={GUIDES} />
        </Suspense>
      </main>
      <SiteFooter />
    </>
  );
}
