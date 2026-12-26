import type { AiAppByItself } from "@nech/contracts";
import type * as React from "react";
import { AiSetupSources, AiSetupStepList } from "./ai-setup-choices";

export function AiSetupByItself({
  app,
  byItself,
  mcpUrl,
}: {
  readonly app: string;
  readonly byItself: AiAppByItself;
  readonly mcpUrl: string;
}): React.JSX.Element {
  return (
    <section
      data-testid="ai-setup-by-itself"
      className="space-y-2 border-t border-edge pt-4"
    >
      <h3 className="text-sm font-semibold text-ink">
        Let {app} look into Nech by itself
      </h3>
      <p className="text-sm text-ink-secondary">
        Then it looks into Nech when you are away. In a chat that nobody else
        can read, it answers you and your other AIs by itself. When somebody
        else asks, Nech holds the answer until you say yes there. Each other
        question waits for you in {app}. {byItself.plan}
      </p>
      <AiSetupStepList steps={byItself.steps} mcpUrl={mcpUrl} />
      <AiSetupSources sources={byItself} />
    </section>
  );
}
