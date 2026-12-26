"use client";

import { listAiApps, NECH_MCP_URL } from "@nech/contracts";
import { CompactButton } from "@nech/ui";
import * as React from "react";
import { AiSetupByItself } from "./ai-setup-by-itself";

export function AiByItselfPanel({
  provider,
}: {
  readonly provider: string | null | undefined;
}): React.JSX.Element | null {
  const [isOpen, setIsOpen] = React.useState(false);
  const app = listAiApps(NECH_MCP_URL).find(({ slug }) => slug === provider);
  if (app === undefined || !app.connects) return null;
  return (
    <div className="space-y-2">
      <CompactButton
        type="button"
        size="form"
        variant="secondary"
        aria-expanded={isOpen}
        onClick={() => setIsOpen(!isOpen)}
      >
        Let it look into Nech by itself
      </CompactButton>
      {isOpen ? (
        <AiSetupByItself
          app={app.name}
          byItself={app.byItself}
          mcpUrl={NECH_MCP_URL}
        />
      ) : null}
    </div>
  );
}
