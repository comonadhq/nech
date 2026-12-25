"use client";

import { AgentPicksProvider } from "../marketing/agent-picks";
import { WaitlistAction } from "../marketing/waitlist-action";

export function BandForm() {
  return (
    <AgentPicksProvider>
      <WaitlistAction tone="cobalt" />
    </AgentPicksProvider>
  );
}
