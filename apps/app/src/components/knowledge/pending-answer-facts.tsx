import type * as React from "react";
import { showHiddenCharacters } from "../../lib/approval-text";
import { formatUtcDateTime } from "../../lib/shared";
import { describeGoesOut } from "../../lib/what-goes-out";
import {
  agentOf,
  chatOf,
  hiddenSourcesOf,
  nameOf,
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

function GoesOutFacts({
  item,
  isChanged,
}: {
  readonly item: PendingMessage;
  readonly isChanged: boolean;
}): React.JSX.Element | null {
  if (item.goesOut === undefined) return null;
  const words = describeGoesOut({
    message: item,
    goesOut: item.goesOut,
    chatName: chatOf(item.chat),
    nameOf,
    isChanged,
  });
  return (
    <>
      {words.notice === null ? null : (
        <Fact label="Notice">{words.notice}</Fact>
      )}
      {words.place === null ? null : <Fact label="Place">{words.place}</Fact>}
      {words.label === null ? null : <Fact label="Label">{words.label}</Fact>}
    </>
  );
}

export function PendingAnswerFacts({
  pending,
  filenames,
  isChanged,
  hasEnd,
}: {
  readonly pending: PendingItem;
  readonly filenames: readonly string[];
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
      {pending.kind === "message" ? (
        <GoesOutFacts item={pending.item} isChanged={isChanged} />
      ) : null}
      {pending.kind === "answer" ? (
        <SourceFacts item={pending.item} isChanged={isChanged} />
      ) : filenames.length === 0 ? null : (
        <Fact label={filenames.length === 1 ? "File" : "Files"}>
          <ul data-testid="held-file-names">
            {filenames.map((filename, index) => (
              <li key={index}>{showHiddenCharacters(filename)}</li>
            ))}
          </ul>
        </Fact>
      )}
      {hasEnd ? (
        <Fact label="Ends">
          {formatUtcDateTime(pending.item.expiresAt)} UTC
        </Fact>
      ) : null}
    </dl>
  );
}
