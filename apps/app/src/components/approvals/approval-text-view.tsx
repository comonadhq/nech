"use client";

import {
  Button,
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@nech/ui";
import { ChevronDown } from "lucide-react";
import Link from "next/link";
import * as React from "react";
import {
  showHiddenCharacters,
  type ApprovalText,
} from "../../lib/approval-text";
import type { ApprovalCardState } from "../../lib/approvals-model";
import { formatUtcDateTime } from "../../lib/shared";
import { PlainParameters, PlainText } from "../plain-parameters";
import { nameWordsOf, startSentence } from "../../lib/participant-name";

function Fact({
  label,
  children,
}: {
  readonly label: string;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  return (
    <div className="grid gap-1 py-2 @xl:grid-cols-[9rem_1fr] @xl:gap-4">
      <dt className="min-w-0 text-ink-secondary">{label}</dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  );
}

function Code({ text }: { readonly text: string }): React.JSX.Element {
  return (
    <code className="font-mono text-xs [overflow-wrap:anywhere]">{text}</code>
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
  hasActionInTitle,
  headingLevel: Heading,
  endRef,
}: {
  readonly card: ApprovalCardState;
  readonly text: ApprovalText;
  readonly isOpen: boolean;
  readonly onOpen: () => void;
  readonly workspaceSlug: string;
  readonly requester: string;
  readonly title: string;
  readonly hasActionInTitle: boolean;
  readonly headingLevel: "h3" | "h4";
  readonly endRef: React.Ref<HTMLSpanElement>;
}): React.JSX.Element {
  const startRef = React.useRef<HTMLHeadingElement>(null);
  const { parameters } = text;
  return (
    <div className="@container space-y-3 text-sm">
      <Heading
        ref={startRef}
        tabIndex={-1}
        className="font-semibold text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
      >
        {title}
      </Heading>
      <dl className="divide-y divide-edge" data-testid="approval-text">
        <Fact label={`What happens, in ${nameWordsOf(requester)}`}>
          <PlainText text={text.consequences} isOpen={isOpen} />
        </Fact>
        {hasActionInTitle ? null : (
          <Fact label="Exact action">
            <Code text={showHiddenCharacters(card.action)} />
          </Fact>
        )}
        <Fact
          label={
            parameters.length === 0
              ? "Parameters"
              : `Parameters (${parameters.length})`
          }
        >
          {parameters.length === 0 ? (
            "None. It permits the action alone."
          ) : (
            <PlainParameters parameters={parameters} isOpen={isOpen} />
          )}
        </Fact>
        {card.artefact ? (
          <Fact label="File version">
            <Code text={card.artefact.versionId} />
          </Fact>
        ) : null}
        {card.anchor.kind === "none" ? null : (
          <Fact label="For">
            <Link
              className="text-accent underline"
              href={
                card.anchor.kind === "request"
                  ? `/w/${workspaceSlug}/work?requestId=${card.anchor.requestId}`
                  : `/w/${workspaceSlug}/work?handoffId=${card.anchor.handoffId}`
              }
            >
              {card.anchor.kind === "request" ? "The Request" : "The Handoff"}
            </Link>
          </Fact>
        )}
        <Fact label="Reason">
          <PlainText text={text.reason} isOpen={isOpen} />
          <span ref={endRef} aria-hidden="true" className="block h-px" />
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
        <CollapsibleTrigger className="min-h-10 w-auto justify-start gap-1.5 text-ink-secondary">
          <ChevronDown className="h-4 w-4" aria-hidden="true" />
          Technical details
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <dl className="divide-y divide-edge">
            <Fact label="Parameters SHA-256">
              <Code text={card.parametersSha256} />
            </Fact>
            {card.artefact ? (
              <Fact label="File SHA-256">
                <Code text={card.artefact.sha256} />
              </Fact>
            ) : null}
            <Fact label="Approval ID">
              <Code text={card.approvalId} />
            </Fact>
            <Fact label="Expires">{formatUtcDateTime(card.expiresAt)} UTC</Fact>
          </dl>
        </CollapsiblePanel>
      </Collapsible>
    </div>
  );
}
