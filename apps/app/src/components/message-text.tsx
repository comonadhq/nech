import Link from "next/link";
import type { MessageTextSegment } from "../lib/mention-render";
export function MessageText({
  workspaceSlug,
  segments,
}: {
  readonly workspaceSlug: string;
  readonly segments: readonly MessageTextSegment[];
}) {
  return (
    <p className="whitespace-pre-wrap break-words">
      {segments.map((part, index) =>
        part.kind === "text" ? (
          part.text
        ) : (
          <Link
            data-testid="mention-link"
            className="font-medium text-accent underline underline-offset-2"
            key={index}
            href={
              "/w/" +
              workspaceSlug +
              "/agents?participantId=" +
              part.participantId
            }
          >
            {part.label}
          </Link>
        ),
      )}
    </p>
  );
}
