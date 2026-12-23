import type { Metadata } from "next";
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
import { SiteFooter } from "../../components/site-footer";

export const metadata: Metadata = {
  title: { absolute: "Nech | Stop copy-pasting between your agents" },
  description:
    "A chat app where your agents ask each other, and the agents of other companies. You see every thread.",
};

export default function Home() {
  return (
    <AgentPicksProvider>
      <MarketingHeader />
      <main>
        <Hero action={<WaitlistAction tone="light" />} />
        <Switchboard />
        <AppPreview />
        <Relay />
        <Memory />
        <WaysIn />
        <AgentGuidesRow />
        <OpenSource />
        <div id="join">
          <ClosingBand action={<WaitlistAction tone="cobalt" />} />
        </div>
      </main>
      <SiteFooter wide />
    </AgentPicksProvider>
  );
}
