"use client";

import { Badge } from "@nech/ui";
import { Bot, Cog, Globe } from "lucide-react";
import type * as React from "react";
import {
  resolveSenderBadgeSpec,
  type SenderKind,
} from "../../lib/agent-onboarding-model";

export interface SenderBadgeProps {
  readonly senderKind: SenderKind | undefined;
  readonly senderPrimaryProvider: string | null | undefined;
}

export function SenderBadge({
  senderKind,
  senderPrimaryProvider,
}: SenderBadgeProps): React.JSX.Element | null {
  const spec = resolveSenderBadgeSpec(senderKind, senderPrimaryProvider);
  if (spec === null) return null;

  return (
    <Badge
      tone={spec.tone}
      data-testid="sender-badge"
      data-sender-kind={spec.kind}
      data-sender-provider={spec.presetSlug ?? undefined}
      className="inline-flex items-center gap-1"
    >
      {spec.kind === "agent" ? (
        <Bot className="h-3 w-3 shrink-0" aria-hidden="true" />
      ) : spec.kind === "service" ? (
        <Cog className="h-3 w-3 shrink-0" aria-hidden="true" />
      ) : (
        <Globe className="h-3 w-3 shrink-0" aria-hidden="true" />
      )}
      <span>{spec.label}</span>
    </Badge>
  );
}
