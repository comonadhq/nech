"use client";

import { Alert, Button } from "@nech/ui";
import { ArrowDown } from "lucide-react";
import * as React from "react";
import {
  buildMessageFeedRows,
  placeNewLine,
  placeUnsent,
  useClientTimeContext,
} from "../lib/message-feed-model";
import {
  countRetried,
  isBehindFiles,
  EMPTY_OUTBOX,
  nextFailedKey,
  type Outbox,
} from "../lib/outbox";
import { firstPlaceOf } from "../lib/first-place";
import { isInFeed, type UnreadMessage } from "../lib/read-position";
import type { WorkspaceShellView } from "../lib/workspace-shell-model";
import { ArtefactAttachmentPicker } from "./feed/artefact-attachment-picker";
import { MessageCard } from "./feed/message-card";
import { FeedDayDivider, FeedNewLine } from "./feed/message-card-header";
import type { ChosenFile } from "../lib/chosen-files";
import { UnsentMessage } from "./feed/unsent-message";
import { useFeedHistory } from "./feed/use-feed-history";
import { useMessageScroll } from "./feed/use-message-scroll";
import type { Reading } from "./feed/use-reading";
import { useIsTouchScreen } from "./feed/use-touch-screen";
import { PictureGallery } from "./files/picture-gallery";
import { COMPOSER_INPUT_ID, type ActiveMemberOption } from "./message-composer";

export { ArtefactAttachmentPicker, MessageCard };

const MAX_SEEK_PAGES = 5;

type FeedPlace =
  | { readonly kind: "ready" }
  | {
      readonly kind: "seeking";
      readonly target: UnreadMessage | null;
      readonly pageLimit: number;
      readonly hasAskedForPage: boolean;
    };

export interface MessageFeedProps {
  readonly workspaceSlug: string;
  readonly view: WorkspaceShellView;
  readonly activeLabel: string;
  readonly members: readonly ActiveMemberOption[];
  readonly reading: Reading;
  readonly outbox?: Outbox | undefined;
  readonly activeThreadRootId?: string | null;
  readonly refreshTick?: number | undefined;
  readonly onOpenThread: (rootMessageId: string) => void;
  readonly onOpenRevisions: (messageId: string) => void;
  readonly onMutated: () => Promise<void>;
  readonly onRetryUnsent?: ((key: string) => void) | undefined;
  readonly onDeleteUnsent?: ((key: string) => void) | undefined;
  readonly onStopUnsent?: ((key: string) => void) | undefined;
  readonly onSendWithout?:
    ((key: string, files: readonly ChosenFile[]) => void) | undefined;
}

export function MessageFeed({
  workspaceSlug,
  view,
  activeLabel,
  members,
  reading,
  outbox = EMPTY_OUTBOX,
  activeThreadRootId = null,
  refreshTick,
  onOpenThread,
  onOpenRevisions,
  onMutated,
  onRetryUnsent,
  onDeleteUnsent,
  onStopUnsent,
  onSendWithout,
}: MessageFeedProps): React.JSX.Element {
  const [place, setPlace] = React.useState<FeedPlace>(() => ({
    kind: "seeking",
    target: reading.unseen.find(isInFeed) ?? null,
    pageLimit: MAX_SEEK_PAGES,
    hasAskedForPage: false,
  }));
  const isAtEndRef = React.useRef(false);
  const isAtEndNow = React.useCallback(() => isAtEndRef.current, []);
  const history = useFeedHistory({
    workspaceSlug,
    view,
    refreshTick,
    isSeeking: place.kind === "seeking",
    isAtEnd: reading.view.isAtEnd,
    isAtEndNow,
  });
  const { messages: orderedMessages, loading, error, loadOlder } = history;
  const { refresh } = history;
  const handleMutated = React.useCallback(async () => {
    await onMutated();
    if (refreshTick === undefined) await refresh();
  }, [onMutated, refresh, refreshTick]);

  const latestViewMessage = view.messages[view.messages.length - 1];
  const timeRefreshKey =
    latestViewMessage !== undefined
      ? `${view.messages.length}:${latestViewMessage.id}:${latestViewMessage.postedAt}`
      : "empty";
  const timeContext = useClientTimeContext(timeRefreshKey);
  const [seek, setSeek] = React.useState(reading.seek);
  if (seek !== reading.seek) {
    setSeek(reading.seek);
    if (reading.seek !== null) {
      setPlace({
        kind: "seeking",
        target: reading.seek.target,
        pageLimit: history.pagesLoaded + MAX_SEEK_PAGES,
        hasAskedForPage: false,
      });
    }
  }
  const { contentRef, showMessage, showEnd, focusView, keepPlaceOfPerson } =
    useMessageScroll({
      isReady: place.kind === "ready",
      isUnseen: reading.isUnseen,
      onSeen: reading.reportSeen,
      onViewChange: (next) => {
        isAtEndRef.current = next.isAtEnd;
        reading.reportView(next);
      },
    });

  const oldest = orderedMessages[0];
  const mustLoadOlder =
    place.kind === "seeking" &&
    place.target !== null &&
    oldest !== undefined &&
    BigInt(oldest.sequence) > BigInt(place.target.sequence) &&
    history.hasOlder &&
    (error === "" || !place.hasAskedForPage) &&
    history.pagesLoaded < place.pageLimit;

  React.useEffect(() => {
    if (!mustLoadOlder || loading) return;
    setPlace((current) =>
      current.kind === "seeking"
        ? { ...current, hasAskedForPage: true }
        : current,
    );
    loadOlder();
  }, [loadOlder, loading, mustLoadOlder]);

  React.useLayoutEffect(() => {
    if (place.kind !== "seeking" || mustLoadOlder) return;
    const first = firstPlaceOf({
      messages: orderedMessages,
      target: place.target,
      hasOlder: false,
    });
    if (keepPlaceOfPerson()) {
      setPlace({ kind: "ready" });
      return;
    }
    if (first.kind === "message") showMessage(first.messageId);
    else showEnd();
    setPlace({ kind: "ready" });
  }, [
    keepPlaceOfPerson,
    mustLoadOlder,
    orderedMessages,
    place,
    showEnd,
    showMessage,
  ]);

  const writtenCount = React.useRef(outbox.length);
  React.useLayoutEffect(() => {
    if (outbox.length > writtenCount.current) showEnd();
    writtenCount.current = outbox.length;
  }, [outbox.length, showEnd]);

  const isTouch = useIsTouchScreen();
  const keepFocus = (unsentKey: string | null): void => {
    requestAnimationFrame(() => {
      const nextButton =
        unsentKey === null
          ? null
          : document.querySelector<HTMLElement>(
              `[data-unsent-key="${CSS.escape(unsentKey)}"] button`,
            );
      if (nextButton !== null) nextButton.focus();
      else if (isTouch) focusView();
      else document.getElementById(COMPOSER_INPUT_ID)?.focus();
    });
  };

  if (orderedMessages.length === 0 && outbox.length === 0) {
    return (
      <div ref={contentRef} className="w-full max-w-4xl">
        <div className="mx-auto w-full rounded-xl border border-dashed border-edge-strong bg-surface p-8 text-center">
          <h2 className="text-base font-semibold text-ink">
            Start the conversation in {activeLabel}
          </h2>
          <p className="mt-1 text-sm text-ink-muted">
            Messages posted here are persisted atomically through the Nech API
            with monotonic sequence numbers.
          </p>
        </div>
      </div>
    );
  }

  const feedRows = placeUnsent(
    placeNewLine(
      buildMessageFeedRows(orderedMessages, timeContext),
      reading.newLine?.sequence ?? null,
    ),
    outbox,
  );
  const { firstVisibleSequence, isAtEnd } = reading.view;
  const newBelow = reading.unseen.filter(
    (message) =>
      isInFeed(message) &&
      firstVisibleSequence !== null &&
      BigInt(message.sequence) >= BigInt(firstVisibleSequence),
  ).length;

  return (
    <div ref={contentRef} className="w-full max-w-4xl">
      {error ? <Alert tone="danger">{error}</Alert> : null}
      {mustLoadOlder ? (
        <p aria-live="polite" className="mb-3 text-xs text-ink-muted">
          Loading the first unread Message...
        </p>
      ) : history.hasOlder ? (
        <div className="mb-3">
          <Button
            size="sm"
            variant="secondary"
            disabled={loading}
            onClick={loadOlder}
          >
            Load older threads
          </Button>
        </div>
      ) : null}
      <PictureGallery
        messages={orderedMessages}
        hasMoreMessages={history.hasOlder}
        surface={{ kind: "workspace", workspaceSlug }}
        timeContext={timeContext}
      >
        <ol
          data-testid="message-feed"
          data-place={place.kind}
          aria-label="Conversation messages"
          aria-busy={place.kind === "seeking"}
          className="space-y-0.5"
        >
          {feedRows.map((row) => {
            switch (row.kind) {
              case "day_divider":
                return (
                  <FeedDayDivider
                    key={`day-${row.dayKey}`}
                    dayKey={row.dayKey}
                    label={row.label}
                  />
                );
              case "new_line":
                return <FeedNewLine key="new-line" />;
              case "message":
                return (
                  <MessageCard
                    key={row.message.id}
                    workspaceSlug={workspaceSlug}
                    view={view}
                    message={row.message}
                    members={members}
                    activeThreadRootId={activeThreadRootId}
                    grouped={row.grouped}
                    timeContext={timeContext}
                    unreadReplyCount={
                      reading.unreadThreads.get(row.message.id)?.count
                    }
                    onOpenThread={onOpenThread}
                    onOpenRevisions={onOpenRevisions}
                    onMutated={handleMutated}
                  />
                );
              case "unsent": {
                const key = row.entry.submission.idempotencyKey;
                return (
                  <UnsentMessage
                    key={key}
                    entry={row.entry}
                    retriedCount={countRetried(outbox, key)}
                    isBehindFiles={isBehindFiles(outbox, row.entry)}
                    onRetry={() => {
                      onRetryUnsent?.(key);
                      keepFocus(null);
                    }}
                    onDelete={() => {
                      onDeleteUnsent?.(key);
                      keepFocus(nextFailedKey(outbox, key));
                    }}
                    onStop={() => onStopUnsent?.(key)}
                    onSendWithout={(files) => {
                      onSendWithout?.(key, files);
                      keepFocus(null);
                    }}
                  />
                );
              }
              default: {
                const unhandled: never = row;
                return unhandled;
              }
            }
          })}
        </ol>
      </PictureGallery>
      {place.kind === "ready" && !isAtEnd ? (
        <div className="pointer-events-none sticky bottom-2 z-10 -mt-8 flex h-8 justify-center">
          <Button
            type="button"
            size="sm"
            variant="secondary"
            data-testid="jump-to-newest"
            className="pointer-events-auto rounded-full shadow-card"
            onClick={() => {
              showEnd();
              focusView();
            }}
          >
            <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              Newest{newBelow > 0 ? ` (${newBelow} new)` : " Message"}
            </span>
          </Button>
        </div>
      ) : null}
    </div>
  );
}
