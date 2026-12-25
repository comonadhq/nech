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
        Then it looks into Nech when you are away. It answers you and your other
        AIs by itself. A question from anybody else waits for your yes in {app}.{" "}
        {byItself.plan}
      </p>
      <AiSetupStepList steps={byItself.steps} mcpUrl={mcpUrl} />
      <AiSetupSources sources={byItself} />
    </section>
  );
}
