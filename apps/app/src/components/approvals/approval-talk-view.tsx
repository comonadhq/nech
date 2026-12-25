import Link from "next/link";
import type * as React from "react";
import type { ApprovalTalk } from "../../lib/approval-talk";
import { showHiddenCharacters } from "../../lib/approval-text";

export function ApprovalTalkView({
  talk,
  threadHref,
}: {
  readonly talk: ApprovalTalk;
  readonly threadHref: string | null;
}): React.JSX.Element {
  return (
    <div className="space-y-2 rounded-lg border border-accent/25 bg-accent-subtle px-4 py-3 text-sm text-ink">
      <p>{talk.state}</p>
      {(
        [
          ["Question", talk.question],
          ["Answer", talk.answer],
        ] as const
      ).map(([label, text]) =>
        text === null || text === "" ? null : (
          <p
            key={label}
            className="whitespace-pre-wrap [overflow-wrap:anywhere]"
          >
            <span className="font-semibold">{label}: </span>
            {showHiddenCharacters(text)}
          </p>
        ),
      )}
      {talk.isAnswerCut ? (
        <p className="font-medium text-warning">
          The answer is longer. Read all of it in the Thread.
        </p>
      ) : null}
      {threadHref === null ? null : (
        <Link
          className="inline-flex min-h-10 items-center text-accent underline"
          href={threadHref}
        >
          Open the Thread
        </Link>
      )}
    </div>
  );
}
