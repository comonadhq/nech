import type { ConnectionSummaryDto } from "@nech/contracts";
import { Alert, AlertDescription, CompactButton } from "@nech/ui";
import Link from "next/link";
import type * as React from "react";
import type { AiTrouble } from "../../lib/ai-trouble";

export interface TroubleWords {
  readonly text: string;
  readonly step: string;
  readonly search: string;
}

const CONNECT_AGAIN = "Connect it again";

export function describeTrouble(
  trouble: AiTrouble | null,
  connections: readonly ConnectionSummaryDto[],
): TroubleWords | null {
  const isStopped =
    connections.length > 0 &&
    connections.every(({ status }) => status === "revoked");
  if (isStopped)
    return {
      text: "It has no access now.",
      step: CONNECT_AGAIN,
      search: "",
    };
  if (trouble === null || trouble.kind === "stopped") return null;
  switch (trouble.kind) {
    case "access_ended":
      return {
        text: connections.some(
          ({ revokeReason }) => revokeReason === "agent_owner_changed",
        )
          ? "Its access ended when it got a new person."
          : "Nech ended its access, because a different person made it.",
        step: CONNECT_AGAIN,
        search: "",
      };
    case "not_sent":
      return {
        text: `It did not hear about some messages: ${trouble.text}.`,
        step: "Look at them",
        search: "tab=deliveries&",
      };
    default: {
      const unhandled: never = trouble.kind;
      return unhandled;
    }
  }
}

export function Trouble({
  trouble,
  connections,
  workspaceSlug,
  participantId,
}: {
  readonly trouble: AiTrouble | null;
  readonly connections: readonly ConnectionSummaryDto[];
  readonly workspaceSlug: string;
  readonly participantId: string;
}): React.JSX.Element | null {
  const words = describeTrouble(trouble, connections);
  return words === null ? null : (
    <Alert
      tone="warning"
      className="mt-4 grid justify-items-start gap-2"
      data-testid="ai-trouble"
    >
      <AlertDescription>{words.text}</AlertDescription>
      <CompactButton
        variant="secondary"
        size="form"
        render={
          <Link
            href={`/w/${workspaceSlug}/connections?${words.search}agent=${participantId}`}
          />
        }
      >
        {words.step}
      </CompactButton>
    </Alert>
  );
}
