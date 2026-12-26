"use client";

import type { WaitingItemDto } from "@nech/contracts";
import { CompactButton } from "@nech/ui";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";
import { waitingItemHref } from "../../lib/agent-reports-model";
import { showHiddenCharacters } from "../../lib/approval-text";
import type { NotDecided } from "../../lib/decision-news";
import type { ItemMemory } from "../../lib/item-memory";
import { formatExpiry } from "../../lib/item-words";
import { parseGetKnowledgeRequestResponse } from "../../lib/m5-client-model";
import { formatUtcDateTime } from "../../lib/shared";
import {
  itemPageHref,
  KIND_WORDS,
  nameWaitingItem,
} from "../../lib/waiting-item-view";
import { formatWorkParty } from "../../lib/work-row";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { ApprovalCard } from "../approvals/approval-card";
import {
  KnowledgeAnswerForm,
  type KnowledgeDraft,
} from "../knowledge/knowledge-answer-form";
import { useOptionalWorkspaceId } from "../providers";
import { useWorkNames } from "../work/use-work-names";
import { WorkItemPane } from "../work/work-item";
import { useWorkspaceEvent } from "../workspace-chrome";
import type { DecisionStore } from "./decision-store";
import {
  DetailFailure,
  NoLongerWaits,
  RefreshFailure,
} from "../list-page/detail-states";
import { PaneFrame } from "../list-page/pane-frame";
import { PaneParty } from "../list-page/pane-party";
import { AccessLostError, readWorkspace } from "../list-page/read-workspace";
import { formatConversationName } from "../list-page/conversation-name";
import { useDecisionKeys } from "../list-page/use-decision-keys";

function QuestionToAnswer({
  item,
  isGone,
  isReadOnly,
  workspaceSlug,
  memory,
  onDecided,
  onNotDecided,
}: {
  readonly item: WaitingItemDto;
  readonly isGone: boolean;
  readonly isReadOnly: boolean;
  readonly workspaceSlug: string;
  readonly memory: ItemMemory<KnowledgeDraft>;
  readonly onDecided: (text: string) => void;
  readonly onNotDecided: (news: NotDecided) => void;
}): React.JSX.Element {
  const workspaceScope = useOptionalWorkspaceId() ?? workspaceSlug;
  const { data, error, refetch } = useQuery({
    queryKey: ["waiting-question", workspaceScope, item.itemId],
    retry: false,
    queryFn: ({ signal }) =>
      readWorkspace({
        workspaceSlug,
        path: `knowledge/${item.itemId}`,
        parse: parseGetKnowledgeRequestResponse,
        failure: "Unable to read this question now.",
        signal,
      }),
  });
  useWorkspaceEvent(["knowledge"], () => void refetch());
  const status = data?.request.status;
  React.useEffect(() => {
    const draft = memory.read(item.itemId);
    if (draft?.isUnknown !== true || status === undefined || status === "open")
      return;
    if (status === "responded") memory.forget(item.itemId);
    else
      memory.write(item.itemId, { ...draft, pending: null, isUnknown: false });
  }, [status, memory, item.itemId]);
  const hasAccess = !(error instanceof AccessLostError);
  if (!hasAccess || (error !== null && data === undefined))
    return (
      <DetailFailure
        reason={
          hasAccess
            ? "Unable to read this question now."
            : "You cannot read this any more, or it is gone."
        }
        onRetry={() => void refetch()}
      />
    );
  if (data === undefined)
    return <p className="text-sm text-ink-secondary">Loading the question</p>;
  const { request } = data;
  const isOpen = request.status === "open" && !isGone;
  return (
    <div className="space-y-4">
      {[
        { label: "Question", text: request.question },
        { label: "Purpose", text: request.purpose },
      ].map(({ label, text }) => (
        <section key={label} className="space-y-1 text-sm text-ink">
          <h3 className="font-semibold">{label}</h3>
          <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">
            {showHiddenCharacters(text)}
          </p>
        </section>
      ))}
      {isOpen ? (
        isReadOnly ? (
          <p className="text-sm font-medium text-warning">
            This Workspace is read-only now. You can answer when it is not.
          </p>
        ) : null
      ) : (
        <NoLongerWaits />
      )}
      <KnowledgeAnswerForm
        workspaceSlug={workspaceSlug}
        knowledgeRequestId={item.itemId}
        memory={memory}
        foldsDetails
        isClosed={!isOpen || isReadOnly}
        onSaved={() => onDecided(`Answer sent. ${item.title}`)}
        onNotSaved={(refusal) =>
          onNotDecided({ itemName: item.title, refusal })
        }
      />
      {error === null ? null : (
        <RefreshFailure onRetry={() => void refetch()} />
      )}
    </div>
  );
}

interface WaitingDetailProps {
  readonly item: WaitingItemDto;
  readonly isGone: boolean;
  readonly isReadOnly: boolean;
  readonly mayUseKeys: () => boolean;
  readonly view: WorkspaceShellView;
  readonly nowMs: number | null;
  readonly store: DecisionStore;
  readonly headingRef: React.Ref<HTMLHeadingElement>;
  readonly onShowNext: (() => void) | null;
  readonly onClose: () => void;
  readonly onDecided: (text: string) => void;
  readonly onNotDecided: (news: NotDecided) => void;
  readonly onChanged: () => void;
}

function WaitingTask({
  item,
  kind,
  isGone,
  mayUseKeys,
  view,
  nowMs,
  store,
  headingRef,
  onShowNext,
  onClose,
  onDecided,
  onNotDecided,
  onChanged,
}: Omit<WaitingDetailProps, "isReadOnly"> & {
  readonly kind: "request" | "handoff";
}): React.JSX.Element {
  const router = useRouter();
  const names = useWorkNames(view, undefined);
  const workspaceSlug = view.workspace.slug;
  const viewerParticipantId = view.viewer.participantId;
  const showNext =
    isGone && onShowNext !== null ? (
      <CompactButton size="form" variant="secondary" onClick={onShowNext}>
        Show the next one
      </CompactButton>
    ) : null;
  return (
    <WorkItemPane
      open={{ kind, itemId: item.itemId }}
      row={undefined}
      view={view}
      names={{
        person: (id) =>
          id === item.from.participantId
            ? formatWorkParty(item.from, viewerParticipantId)
            : names.person(id),
      }}
      nowMs={nowMs ?? Date.now()}
      store={store}
      headingRef={headingRef}
      mayUseKeys={mayUseKeys}
      note={
        isGone ? (
          <div className="mt-3">
            <NoLongerWaits />
          </div>
        ) : null
      }
      footEnd={showNext}
      onClose={onClose}
      onPassOn={() =>
        router.push(`${itemPageHref(workspaceSlug, item)}&new=handoff`)
      }
      onDone={onDecided}
      onNotDecided={onNotDecided}
      onChanged={async () => onChanged()}
    />
  );
}

function WaitingDecision({
  item,
  isGone,
  isReadOnly,
  mayUseKeys,
  view,
  nowMs,
  store,
  headingRef,
  onShowNext,
  onClose,
  onDecided,
  onNotDecided,
  onChanged,
}: WaitingDetailProps): React.JSX.Element {
  const workspaceSlug = view.workspace.slug;
  const viewerParticipantId = view.viewer.participantId;
  const paneRef = React.useRef<HTMLDivElement>(null);
  useDecisionKeys(paneRef, mayUseKeys);

  const showNext =
    isGone && onShowNext !== null ? (
      <CompactButton size="form" variant="secondary" onClick={onShowNext}>
        Show the next one
      </CompactButton>
    ) : null;
  const renderPane = (body: React.ReactNode, foot: React.ReactNode) => (
    <PaneFrame
      kind={KIND_WORDS[item.kind]}
      mark={isGone ? "closed" : "need"}
      state={
        isGone || item.closesAt === null
          ? undefined
          : formatExpiry(item.closesAt, nowMs)
      }
      title={nameWaitingItem(item)}
      headingRef={headingRef}
      chatHref={waitingItemHref(workspaceSlug, item)}
      foot={
        foot === null ? (
          showNext
        ) : (
          <>
            <div className="min-w-0 basis-full py-2">{foot}</div>
            {showNext}
          </>
        )
      }
      onClose={onClose}
      facts={
        <>
          <PaneParty
            party={item.from}
            viewerParticipantId={viewerParticipantId}
          />
          <span className="[overflow-wrap:anywhere]">
            {formatConversationName(item.conversation, view)}
          </span>
          {item.closesAt === null || item.kind === "approval" ? null : (
            <time dateTime={item.closesAt}>
              Until {formatUtcDateTime(item.closesAt)} UTC
            </time>
          )}
          <Link
            href={itemPageHref(workspaceSlug, item)}
            className="text-accent underline"
          >
            Open the full page
          </Link>
        </>
      }
    >
      <div
        ref={paneRef}
        data-testid="waiting-detail"
        className="mt-4 space-y-5"
      >
        {body}
      </div>
    </PaneFrame>
  );
  if (item.kind === "approval")
    return (
      <ApprovalCard
        approvalId={item.itemId}
        workspaceSlug={workspaceSlug}
        viewer={viewerParticipantId}
        place="home"
        frame={renderPane}
        isGone={isGone}
        memory={store.approvals}
        onChange={onChanged}
        onDecided={onDecided}
        onNotDecided={onNotDecided}
      />
    );
  return renderPane(
    <QuestionToAnswer
      item={item}
      isGone={isGone}
      isReadOnly={isReadOnly}
      workspaceSlug={workspaceSlug}
      memory={store.questions}
      onDecided={onDecided}
      onNotDecided={onNotDecided}
    />,
    null,
  );
}

export function WaitingDetail(props: WaitingDetailProps): React.JSX.Element {
  const { kind } = props.item;
  return kind === "request" || kind === "handoff" ? (
    <WaitingTask {...props} kind={kind} />
  ) : (
    <WaitingDecision {...props} />
  );
}
