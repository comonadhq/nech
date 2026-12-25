"use client";

import {
  Button,
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@nech/ui";
import Link from "next/link";
import * as React from "react";
import {
  foldText,
  isLongText,
  type ApprovalText,
} from "../../lib/approval-text";
import type { ApprovalCardState } from "../../lib/approvals-model";
import { formatUtcDateTime } from "../../lib/shared";
import { startSentence } from "./participant-name";

function PlainText({
  text,
  isOpen,
  isCode = false,
}: {
  readonly text: string;
  readonly isOpen: boolean;
  readonly isCode?: boolean;
}): React.JSX.Element {
  const folded = !isOpen && isLongText(text) ? foldText(text) : null;
  return (
    <span
      className={`block whitespace-pre-wrap [overflow-wrap:anywhere] ${isCode ? "rounded-md border border-edge bg-surface-subtle px-2 py-1 font-mono text-xs" : ""}`}
    >
      {folded === null ? (
        text
      ) : (
        <>
          {folded.start}
          <span className="block font-sans text-xs font-medium text-warning">
            … {folded.hidden}
          </span>
        </>
      )}
    </span>
  );
}

function Fact({
  label,
  children,
}: {
  readonly label: React.ReactNode;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  return (
    <div className="grid gap-1 py-2 sm:grid-cols-[9rem_1fr] sm:gap-4">
      <dt className="min-w-0 text-ink-secondary [overflow-wrap:anywhere]">
        {label}
      </dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  );
}

export function ApprovalTextView({
  card,
  text,
  isOpen,
  onOpen,
  workspaceSlug,
  requester,
  title,
}: {
  readonly card: ApprovalCardState;
  readonly text: ApprovalText;
  readonly isOpen: boolean;
  readonly onOpen: () => void;
  readonly workspaceSlug: string;
  readonly requester: string;
  readonly title: string;
}): React.JSX.Element {
  const startRef = React.useRef<HTMLHeadingElement>(null);
  return (
    <div className="space-y-4 text-sm">
      <h4
        ref={startRef}
        tabIndex={-1}
        className="font-semibold text-ink focus-visible:outline-none"
      >
        {title}
      </h4>
      <dl className="divide-y divide-edge" data-testid="approval-text">
        <Fact label="Consequences">
          <PlainText text={text.consequences} isOpen={isOpen} />
        </Fact>
        <Fact label="Action">
          <PlainText text={card.action} isOpen isCode />
        </Fact>
        {text.parameters.length === 0 ? (
          <Fact label="Parameters">None. It permits the action alone.</Fact>
        ) : (
          text.parameters.map((parameter, index) => (
            <Fact
              key={index}
              label={<PlainText text={parameter.name} isOpen={isOpen} />}
            >
              <PlainText text={parameter.text} isOpen={isOpen} isCode />
            </Fact>
          ))
        )}
        {card.artefact ? (
          <Fact label="File version">
            <PlainText text={card.artefact.versionId} isOpen isCode />
          </Fact>
        ) : null}
        {card.anchor.kind === "none" ? null : (
          <Fact label="For">
            <Link
              className="text-accent underline"
              href={
                card.anchor.kind === "request"
                  ? `/w/${workspaceSlug}/requests?requestId=${card.anchor.requestId}`
                  : `/w/${workspaceSlug}/handoffs?handoffId=${card.anchor.handoffId}`
              }
            >
              {card.anchor.kind === "request" ? "The Request" : "The Handoff"}
            </Link>
          </Fact>
        )}
        <Fact label="Reason">
          <PlainText text={text.reason} isOpen={isOpen} />
        </Fact>
        <Fact label="Used once">
          {startSentence(requester)} cannot change this Approval or use it
          again.
        </Fact>
      </dl>
      {isOpen || !text.isLong ? null : (
        <Button
          variant="secondary"
          size="lg"
          data-decision="open-text"
          onClick={() => {
            onOpen();
            startRef.current?.focus();
          }}
        >
          Show all of the text
        </Button>
      )}
      <Collapsible>
        <CollapsibleTrigger className="w-auto text-ink-secondary">
          Technical details
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <dl className="divide-y divide-edge">
            <Fact label="Parameters SHA-256">
              <PlainText text={card.parametersSha256} isOpen isCode />
            </Fact>
            {card.artefact ? (
              <Fact label="File SHA-256">
                <PlainText text={card.artefact.sha256} isOpen isCode />
              </Fact>
            ) : null}
            <Fact label="Approval ID">
              <PlainText text={card.approvalId} isOpen isCode />
            </Fact>
            <Fact label="Expires">{formatUtcDateTime(card.expiresAt)} UTC</Fact>
          </dl>
        </CollapsiblePanel>
      </Collapsible>
    </div>
  );
}
