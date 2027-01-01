"use client";
import { StructuredDataCard } from "../structured-data-card";
import type { RichTextDocument } from "@nech/contracts";
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  ParticipantAvatar,
} from "@nech/ui";
import * as React from "react";
import { feedTop, type FeedPosition } from "../../lib/guest-history";
import {
  buildMessageFeedRows,
  formatMessageTimestamp,
  useClientTimeContext,
} from "../../lib/message-feed-model";
import {
  buildRichMessageView,
  groupMessageBlockRuns,
  richTextDocumentAt,
  type BlockBesideFiles,
} from "../../lib/rich-message";
import type { FileSurface } from "../../lib/shared-files";
import { MessageReactions } from "../feed/message-reactions";
import { SenderBadge } from "../feed/sender-badge";
import { MessageFiles } from "../files/message-files";
import { PictureGallery } from "../files/picture-gallery";
import { RichTextView } from "../rich-message/rich-text-view";
import { useWorkspaceOrigins } from "../rich-message/use-workspace-origins";
import type { GuestMessagesPanelProps } from "./guest-messages-panel";
function renderGuestBlock(
  block: BlockBesideFiles,
  index: number,
  documents: readonly (RichTextDocument | null)[],
): React.JSX.Element {
  switch (block.type) {
    case "data":
      return <StructuredDataCard key={index} block={block} />;
    case "text":
      return (
        <RichTextView
          key={index}
          document={richTextDocumentAt(documents, index, block.text)}
          surface="guest"
          className="text-[15px] text-ink sm:text-sm"
        />
      );
    case "redacted":
      return (
        <p key={index} className="text-xs italic text-ink-muted">
          This text is not here any more.
        </p>
      );
    case "request_ref":
      return (
        <Badge
          key={index}
          tone="neutral"
          className="inline-block max-w-full shrink whitespace-normal break-words"
        >
          Request {block.status.replaceAll("_", " ")}
        </Badge>
      );
    case "handoff_ref":
      return (
        <Badge
          key={index}
          tone="neutral"
          className="inline-block max-w-full shrink whitespace-normal break-words"
        >
          Handoff {block.status.replaceAll("_", " ")}
        </Badge>
      );
    case "knowledge_ref":
      return (
        <Badge
          key={index}
          tone="neutral"
          className="inline-block max-w-full shrink whitespace-normal break-words"
        >
          Question {block.status.replaceAll("_", " ")}
        </Badge>
      );
    case "unsupported":
      return (
        <p key={index} className="text-xs italic text-ink-muted">
          This page cannot show this part of the message.
        </p>
      );
    default: {
      const unreachable: never = block;
      return unreachable;
    }
  }
}

export function GuestFeed({
  session,
  messages,
  pinnedRoot,
  activeThreadRootId,
  loading,
  sending,
  error,
  onReaction,
  onSelectThread,
  history,
}: GuestMessagesPanelProps): React.JSX.Element {
  const { hasMoreMessages, loadingOlder, olderError, loadOlder } = history;
  const timeContext = useClientTimeContext();
  const { origins: workspaceOrigins, hasResolvedOrigin } =
    useWorkspaceOrigins();
  const surface: FileSurface = {
    kind: "guest",
    contactId: session.contactId,
  };

  const isThreadOnly = session.historyMode === "thread_only";
  const displayedMessages = React.useMemo(() => {
    if (pinnedRoot === null) return messages;
    const withoutDup = messages.filter((item) => item.id !== pinnedRoot.id);
    return [pinnedRoot, ...withoutDup];
  }, [messages, pinnedRoot]);

  const rows = React.useMemo(
    () => buildMessageFeedRows(displayedMessages, timeContext),
    [displayedMessages, timeContext],
  );
  const scroller = React.useRef<HTMLDivElement>(null);
  const position = React.useRef<FeedPosition>({
    top: 0,
    height: 0,
    atBottom: true,
  });
  const first = displayedMessages.at(0)?.id;
  const previous = React.useRef(first);
  function remember(node: HTMLDivElement) {
    position.current = {
      top: node.scrollTop,
      height: node.scrollHeight,
      atBottom: node.scrollHeight - node.clientHeight - node.scrollTop <= 4,
    };
  }
  React.useLayoutEffect(() => {
    const node = scroller.current;
    if (!node) return;
    if (position.current.atBottom || previous.current !== first) {
      node.scrollTop = feedTop(position.current, node.scrollHeight);
    }
    previous.current = first;
    remember(node);
  }, [first, rows, loadingOlder, olderError]);
  React.useLayoutEffect(() => {
    const node = scroller.current;
    if (!node) return;
    const observer = new ResizeObserver(() => {
      if (position.current.atBottom) node.scrollTop = node.scrollHeight;
      remember(node);
    });
    observer.observe(node);
    if (node.firstElementChild) observer.observe(node.firstElementChild);
    return () => observer.disconnect();
  }, []);
  return (
    <div
      ref={scroller}
      data-testid="guest-feed"
      role="region"
      aria-label="Messages"
      onScroll={(event) => remember(event.currentTarget)}
      className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain [overflow-anchor:none]"
    >
      <div className="px-3 py-2 sm:px-5">
        {hasMoreMessages ? (
          <div className="flex flex-col items-center gap-1">
            {olderError ? (
              <Alert tone="danger" className={loadingOlder ? "invisible" : ""}>
                <AlertDescription>{olderError}</AlertDescription>
              </Alert>
            ) : null}
            <Button
              size="lg"
              variant="secondary"
              type="button"
              disabled={loadingOlder}
              onClick={loadOlder}
            >
              {loadingOlder
                ? "Loading older messages..."
                : "Load older messages"}
            </Button>
          </div>
        ) : null}
        {error !== null ? (
          <Alert tone="danger">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}

        {loading && displayedMessages.length === 0 ? (
          <p className="text-sm text-ink-muted">Loading messages...</p>
        ) : displayedMessages.length === 0 ? (
          <p className="text-sm text-ink-muted" data-testid="guest-empty-feed">
            You see no message yet. New messages show here.
          </p>
        ) : (
          <PictureGallery
            messages={displayedMessages}
            hasMoreMessages={hasMoreMessages}
            surface={surface}
            timeContext={timeContext}
          >
            <ul
              className="divide-y divide-edge"
              data-testid="guest-message-list"
            >
              {rows.map((row) => {
                if (row.kind === "day_divider")
                  return (
                    <li
                      key={row.dayKey}
                      className="py-2 text-center text-xs font-medium text-ink-muted"
                    >
                      {row.label}
                    </li>
                  );
                const msg = row.message;
                const timestamp = formatMessageTimestamp(
                  msg.postedAt,
                  timeContext,
                );
                const isRoot = msg.id === pinnedRoot?.id;
                const guestRich =
                  msg.status !== "deleted"
                    ? buildRichMessageView({
                        cacheId: `guest:${msg.id}:${msg.revisionCount}`,
                        blocks: msg.blocks,
                        mentions: msg.mentions,
                        surface: {
                          kind: "guest",
                          workspaceOrigins,
                          hasResolvedOrigin,
                        },
                      })
                    : { documents: [], unlinkedChips: [] };
                return (
                  <li
                    key={msg.id}
                    data-testid={`guest-message-${msg.id}`}
                    className="py-2"
                  >
                    <div className="flex items-center justify-between gap-1">
                      <div className="flex min-w-0 items-center gap-2">
                        <ParticipantAvatar
                          participantId={msg.senderParticipantId}
                          displayName={msg.senderDisplayName}
                          senderKind={msg.senderKind}
                          primaryProvider={msg.senderPrimaryProvider}
                          senderHarness={msg.senderHarness}
                          surface="guest"
                          size="sm"
                        />
                        <span className="truncate text-sm font-medium text-ink">
                          {msg.senderDisplayName}
                        </span>
                        <SenderBadge
                          senderKind={msg.senderKind}
                          senderPrimaryProvider={msg.senderPrimaryProvider}
                          senderHarness={msg.senderHarness}
                          surface="guest"
                        />
                        {isRoot ? (
                          <Badge tone="accent">First message</Badge>
                        ) : null}
                        <time
                          dateTime={msg.postedAt}
                          title={timestamp.tooltip}
                          aria-label={timestamp.tooltip}
                          className="shrink-0 text-xs text-ink-muted"
                        >
                          {timestamp.label}
                        </time>
                      </div>{" "}
                      {!isThreadOnly &&
                      msg.threadRootMessageId === null &&
                      activeThreadRootId === null ? (
                        <div>
                          <Button
                            type="button"
                            variant="ghost"
                            size="lg"
                            disabled={sending}
                            onClick={() => onSelectThread(msg.id)}
                          >
                            {msg.replyCount > 0 ? (
                              `Open thread (${msg.replyCount})`
                            ) : (
                              <>
                                Reply<span className="sr-only"> in thread</span>
                              </>
                            )}
                          </Button>
                        </div>
                      ) : null}
                    </div>
                    <div className="min-w-0 space-y-2 wrap-anywhere sm:pl-9">
                      {msg.status === "deleted" ? (
                        <p className="text-xs italic text-ink-muted">
                          Message deleted.
                        </p>
                      ) : (
                        groupMessageBlockRuns(msg.blocks).flatMap((run) => {
                          switch (run.kind) {
                            case "text_run":
                              return run.entries.map(({ block, index }) =>
                                renderGuestBlock(
                                  block,
                                  index,
                                  guestRich.documents,
                                ),
                              );
                            case "file_run":
                              return (
                                <MessageFiles
                                  key={`files-${run.files[0]?.index}`}
                                  messageId={msg.id}
                                  files={run.files}
                                  surface={surface}
                                />
                              );
                            case "block":
                              return renderGuestBlock(
                                run.block,
                                run.index,
                                guestRich.documents,
                              );
                            default: {
                              const unreachable: never = run;
                              return unreachable;
                            }
                          }
                        })
                      )}
                      {msg.status === "live" &&
                      msg.blocks[0].type !== "redacted" ? (
                        <MessageReactions
                          message={msg}
                          canSend={session.scopes.includes("messages:send")}
                          target={{
                            kind: "guest",
                            contactId: session.contactId,
                          }}
                          onMutated={onReaction}
                        />
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          </PictureGallery>
        )}
      </div>
    </div>
  );
}
