import Link from "next/link";
import type * as React from "react";
import { showHiddenCharacters } from "../../lib/approval-text";
import { formatUtcDateTime } from "../../lib/shared";
import {
  agentOf,
  hiddenSourcesOf,
  readersOf,
  sourceTitle,
  type PendingAnswer,
} from "./pending-answer-text";
import type { PendingItem, PendingMessage } from "./pending-item";

function Fact({
  label,
  children,
}: {
  readonly label: string;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  return (
    <>
      <dt className="text-sm text-ink-muted">{label}</dt>
      <dd className="space-y-2">{children}</dd>
    </>
  );
}

function SourceFacts({
  item,
  isChanged,
}: {
  readonly item: PendingAnswer;
  readonly isChanged: boolean;
}): React.JSX.Element {
  const hidden = hiddenSourcesOf(item);
  return (
    <>
      {hidden !== null && !isChanged ? (
        <Fact label="Not shown">{hidden}</Fact>
      ) : null}
      <Fact label="Source">
        {item.sources.length === 0 ? (
          <p>{agentOf(item)} named no source</p>
        ) : (
          item.sources.map((source, index) => (
            <div key={index}>
              <p>{sourceTitle(source)}</p>
              {source.kind === "message" && source.quote !== null ? (
                <blockquote className="border-l-2 border-edge pl-3 text-sm">
                  {showHiddenCharacters(source.quote)}
                </blockquote>
              ) : null}
            </div>
          ))
        )}
      </Fact>
    </>
  );
}

function FileFacts({
  item,
  filesAddress,
}: {
  readonly item: PendingMessage;
  readonly filesAddress: string | null;
}): React.JSX.Element {
  const files = item.filenames.length === 1 ? "the file" : "the files";
  return (
    <Fact label="Files">
      <ul>
        {item.filenames.map((filename, index) => (
          <li key={index}>{showHiddenCharacters(filename)}</li>
        ))}
      </ul>
      {item.blockedBy !== null ? null : (
        <p className="text-sm font-medium">
          You cannot open {files} here yet.{" "}
          {filesAddress === null ? (
            `Ask ${agentOf(item)} what is in ${item.filenames.length === 1 ? "it" : "them"} before you send.`
          ) : (
            <Link
              href={filesAddress}
              className="text-accent underline underline-offset-2 hover:text-accent-hover"
            >
              Look at {files} in the Library before you send
            </Link>
          )}
        </p>
      )}
    </Fact>
  );
}

export function PendingAnswerFacts({
  pending,
  filesAddress,
  isChanged,
  hasEnd,
}: {
  readonly pending: PendingItem;
  readonly filesAddress: string | null;
  readonly isChanged: boolean;
  readonly hasEnd: boolean;
}): React.JSX.Element {
  return (
    <dl className="grid grid-cols-[5rem_minmax(0,1fr)] items-baseline gap-x-4 gap-y-2 [overflow-wrap:anywhere]">
      <Fact label="Read by">
        <ul>
          {readersOf(pending.item).map((reader) => (
            <li key={reader}>{reader}</li>
          ))}
        </ul>
      </Fact>
      {pending.kind === "answer" ? (
        <SourceFacts item={pending.item} isChanged={isChanged} />
      ) : pending.item.filenames.length === 0 ? null : (
        <FileFacts item={pending.item} filesAddress={filesAddress} />
      )}
      {hasEnd ? (
        <Fact label="Ends">
          {formatUtcDateTime(pending.item.expiresAt)} UTC
        </Fact>
      ) : null}
    </dl>
  );
}
