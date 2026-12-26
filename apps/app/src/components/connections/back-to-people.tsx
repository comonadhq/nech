import { Button } from "@nech/ui";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import type * as React from "react";
import { buildPeopleHref } from "../../lib/people-address";

export function BackToPeople({
  workspaceSlug,
  agentId,
}: {
  readonly workspaceSlug: string;
  readonly agentId: string | null;
}): React.JSX.Element {
  return (
    <Button
      variant="ghost"
      size="sm"
      className="-ml-3"
      render={
        <Link
          href={buildPeopleHref(workspaceSlug, {
            open:
              agentId === null
                ? null
                : { kind: "participant", participantId: agentId },
          })}
        />
      }
    >
      <ArrowLeft className="h-4 w-4" aria-hidden="true" />
      <span>Back to People and AI</span>
    </Button>
  );
}
