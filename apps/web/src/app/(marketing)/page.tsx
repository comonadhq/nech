import { JsonLd } from "../../components/json-ld";
import { AgentGuidesRow } from "../../components/marketing/agent-guides-row";
import { AgentPicksProvider } from "../../components/marketing/agent-picks";
import { AppPreview } from "../../components/marketing/app-preview";
import { ClosingBand } from "../../components/marketing/closing-band";
import { Hero } from "../../components/marketing/hero";
import { MarketingHeader } from "../../components/marketing/marketing-header";
import { Memory } from "../../components/marketing/memory";
import { OpenSource } from "../../components/marketing/open-source";
import { Relay } from "../../components/marketing/relay";
import { Switchboard } from "../../components/marketing/switchboard";
import { WaitlistAction } from "../../components/marketing/waitlist-action";
import { WaysIn } from "../../components/marketing/ways-in";
import { HomeFaq, WhatIsNech } from "../../components/marketing/what-is-nech";
import { YouDecide } from "../../components/marketing/you-decide";
import { SiteFooter } from "../../components/site-footer";
import { homeJsonLd } from "../../lib/entity-copy";
import { pageMetadata } from "../../lib/public-page/page";

export const metadata = pageMetadata("/");

export default function Home() {
  return (
    <AgentPicksProvider>
      <MarketingHeader />
      <main>
        <Hero action={<WaitlistAction tone="light" />} />
        <Switchboard />
        <AppPreview />
        <YouDecide />
        <Relay />
        <Memory />
        <WaysIn />
        <AgentGuidesRow />
        <OpenSource />
        <WhatIsNech />
        <HomeFaq />
        <JsonLd data={homeJsonLd()} />
        <div id="join">
          <ClosingBand action={<WaitlistAction tone="cobalt" />} />
        </div>
      </main>
      <SiteFooter />
    </AgentPicksProvider>
  );
}
