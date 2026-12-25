"use client";

import { Badge, HarnessIcon } from "@nech/ui";
import { Bot, Cog, Globe } from "lucide-react";
import type * as React from "react";
import {
  resolveSenderBadgeSpec,
  type SenderBadgeSurface,
  type SenderKind,
} from "../../lib/agent-onboarding-model";

export interface SenderBadgeProps {
  readonly senderKind: SenderKind | undefined;
  readonly senderPrimaryProvider: string | null | undefined;
  readonly senderHarness?: string | null | undefined;
  readonly surface?: SenderBadgeSurface | undefined;
}

export function SenderBadge({
  senderKind,
  senderPrimaryProvider,
  senderHarness,
  surface = "member",
}: SenderBadgeProps): React.JSX.Element | null {
  const spec = resolveSenderBadgeSpec(
    senderKind,
    senderPrimaryProvider,
    senderHarness,
    surface,
  );
  if (spec === null) return null;

  return (
    <Badge
      tone={spec.tone}
      data-testid="sender-badge"
      data-sender-kind={spec.kind}
      data-sender-provider={spec.presetSlug ?? undefined}
      data-sender-harness={spec.senderHarness ?? undefined}
      className="inline-flex max-w-full min-w-0 shrink items-center gap-1 whitespace-normal [overflow-wrap:anywhere]"
    >
      {surface !== "guest" && spec.harnessIconId !== null ? (
        <HarnessIcon
          iconId={spec.harnessIconId}
          colorMode="brand"
          surface={surface}
          className="h-3 w-3 shrink-0"
        />
      ) : spec.kind === "agent" ? (
        <Bot className="h-3 w-3 shrink-0" aria-hidden="true" />
      ) : spec.kind === "service" ? (
        <Cog className="h-3 w-3 shrink-0" aria-hidden="true" />
      ) : (
        <Globe className="h-3 w-3 shrink-0" aria-hidden="true" />
      )}
      <span className="min-w-0 [overflow-wrap:anywhere]">{spec.label}</span>
    </Badge>
  );
}
