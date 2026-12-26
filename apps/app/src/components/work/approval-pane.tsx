"use client";

import * as React from "react";
import {
  describeAnswer,
  toApprovalRow,
  type ApprovalReader,
} from "../../lib/approval-rows";
import { showHiddenCharacters } from "../../lib/approval-text";
import type { NotDecided } from "../../lib/decision-news";
import { formatExpiry } from "../../lib/item-words";
import { formatWorkParty } from "../../lib/work-row";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { ApprovalCard } from "../approvals/approval-card";
import { useApprovalDetail } from "../approvals/use-approval-detail";
import type { DecisionStore } from "../home/decision-store";
import { PaneFrame } from "../list-page/pane-frame";
import { PaneParty } from "../list-page/pane-party";
import { useDecisionKeys } from "../list-page/use-decision-keys";
import { APPROVAL_MARKS, type ApprovalRowsReader } from "./approval-rows";

function findChatPath(view: WorkspaceShellView, chatId: string): string | null {
  const base = `/w/${view.workspace.slug}`;
  const channel = view.channels.find((one) => one.conversationId === chatId);
  if (channel !== undefined) return `${base}/channels/${channel.slug}`;
  return view.directMessages.some((one) => one.conversationId === chatId)
    ? `${base}/dm/${chatId}`
    : null;
}

export function ApprovalPane({
  approvalId,
  view,
  reader,
  isWaitingForViewer,
  store,
  headingRef,
  mayUseKeys,
  onClose,
  onDecided,
  onNotDecided,
  onChanged,
}: {
  readonly approvalId: string;
  readonly view: WorkspaceShellView;
  readonly reader: ApprovalRowsReader;
  readonly isWaitingForViewer: ApprovalReader["isWaitingForViewer"];
  readonly store: DecisionStore;
  readonly headingRef: React.Ref<HTMLHeadingElement>;
  readonly mayUseKeys: () => boolean;
  readonly onClose: () => void;
  readonly onDecided: (text: string) => void;
  readonly onNotDecided: (news: NotDecided) => void;
  readonly onChanged: () => void;
}): React.JSX.Element {
  const { viewerId, nowMs, partyOf, chatOf } = reader;
  const insideRef = React.useRef<HTMLDivElement>(null);
  useDecisionKeys(insideRef, mayUseKeys);
  const { data, isFetching } = useApprovalDetail(
    view.workspace.slug,
    approvalId,
  );
  const approval = data?.approval ?? null;
  const row =
    approval === null
      ? null
      : toApprovalRow(approval, { viewerId, nowMs, isWaitingForViewer });
  const frame = (body: React.ReactNode, foot: React.ReactNode) => (
    <PaneFrame
      kind="Approval"
      mark={row === null ? "clear" : APPROVAL_MARKS[row.group]}
      state={
        row === null
          ? undefined
          : row.group === "decided"
            ? describeAnswer(row, nowMs).text
            : formatExpiry(row.expiresAt, nowMs)
      }
      title={
        approval !== null
          ? showHiddenCharacters(approval.action)
          : isFetching
            ? "Loading"
            : "Not here"
      }
      headingRef={headingRef}
      chatHref={row === null ? null : findChatPath(view, row.conversationId)}
      foot={
        foot === null ? null : (
          <div className="min-w-0 basis-full py-2">{foot}</div>
        )
      }
      onClose={onClose}
      facts={
        row === null ? null : (
          <>
            <PaneParty
              party={partyOf(row.requesterId)}
              viewerParticipantId={viewerId}
            />
            <span>
              {row.approverId === viewerId
                ? "You decide"
                : `${formatWorkParty(partyOf(row.approverId), viewerId)} decides`}
            </span>
            <span className="[overflow-wrap:anywhere]">
              {chatOf(row.conversationId)}
            </span>
          </>
        )
      }
    >
      <div
        ref={insideRef}
        data-testid="work-approval"
        className="mt-4 space-y-5"
      >
        {body}
      </div>
    </PaneFrame>
  );
  return (
    <ApprovalCard
      approvalId={approvalId}
      workspaceSlug={view.workspace.slug}
      viewer={viewerId}
      place="work"
      frame={frame}
      memory={store.approvals}
      onChange={onChanged}
      onDecided={onDecided}
      onNotDecided={onNotDecided}
    />
  );
}
