"use client";

import { Alert, Label, Textarea } from "@nech/ui";
import * as React from "react";
import { showHiddenCharacters } from "../../lib/approval-text";
import type { NotDecided } from "../../lib/decision-news";
import type { HeldDraft } from "../../lib/held-draft";
import type { ItemMemory } from "../../lib/item-memory";
import { useSeenEnd } from "../approvals/use-seen-end";
import { Check } from "../workspace-chrome";
import { PendingAnswerFacts } from "./pending-answer-facts";
import { PendingAnswerFoot } from "./pending-answer-foot";
import {
  agentOf,
  limitsOf,
  reachInChat,
  reachInWorkspace,
} from "./pending-answer-text";
import { readOnlyTextOf, wordsOf, type PendingItem } from "./pending-item";
import { useHeldDecision } from "./use-held-decision";

export interface HeldPane {
  readonly title: string;
  readonly isReadOnly: boolean;
  readonly render: (
    body: React.ReactNode,
    foot: React.ReactNode,
  ) => React.JSX.Element;
}

export function PendingAnswerCard({
  pending,
  isWaiting,
  workspace,
  filesAddress,
  memory,
  pane,
  onDecided,
  onNotDecided,
  onStale,
}: {
  readonly pending: PendingItem;
  readonly isWaiting: boolean;
  readonly workspace: { readonly slug: string; readonly name: string };
  readonly filesAddress: string | null;
  readonly memory?: ItemMemory<HeldDraft> | undefined;
  readonly pane?: HeldPane;
  readonly onDecided: (text: string) => void;
  readonly onNotDecided?: (news: NotDecided) => void;
  readonly onStale: () => void;
}): React.JSX.Element {
  const { item } = pending;
  const words = wordsOf(pending);
  const isInPane = pane !== undefined;
  const isReadOnly = pane?.isReadOnly === true;
  const decision = useHeldDecision({
    pending,
    words,
    isWaiting,
    workspaceSlug: workspace.slug,
    memory,
    onDecided,
    onNotDecided,
    onStale,
  });
  const { text, result, always, isOpen, isLocked, hasNewReaders } = decision;
  const seenEnd = useSeenEnd(
    isInPane,
    `${item.id} ${text === null ? "of the AI" : "own"}`,
  );
  const resultRef = React.useRef<HTMLDivElement>(null);
  const titleId = React.useId();
  const textId = React.useId();
  const textRef = React.useRef<HTMLTextAreaElement>(null);
  React.useEffect(() => {
    if (result !== null) resultRef.current?.focus();
  }, [result]);

  const agentName = agentOf(item);
  const limits = pending.kind === "answer" ? limitsOf(pending.item) : null;
  const reach =
    words.blocker === null ? reachInChat(item, workspace.name) : null;
  const mayAskNoMore = pending.kind === "message" && reach !== null;
  const lastingYes =
    pending.kind === "message" || words.blocker !== null
      ? []
      : [
          ...(reach === null ? [] : [{ always: "chat" as const, whom: reach }]),
          ...(item.mayPermitWorkspace
            ? [
                {
                  always: "workspace" as const,
                  whom: reachInWorkspace(workspace.name),
                },
              ]
            : []),
        ];
  const asked =
    isInPane && pending.kind === "answer" ? words.title : words.askerText;
  const textWithMarks = text === null ? null : showHiddenCharacters(text);
  const endHere = `You can end this on the page of ${agentName}.`;

  const body = (
    <div
      data-testid={isInPane ? "pending-answer" : undefined}
      className={`space-y-4 [overflow-wrap:anywhere] ${isInPane ? "text-sm" : ""}`}
    >
      <div className="space-y-1">
        <p className={isInPane ? undefined : "text-sm text-ink-muted"}>
          {isInPane ? words.lead : words.place}
        </p>
        {isInPane ? null : (
          <h3 id={titleId} className="font-medium">
            {words.title}
          </h3>
        )}
        {words.details.map((detail) => (
          <p key={detail} className="text-sm">
            {detail}
          </p>
        ))}
        {asked === null || asked === pane?.title ? null : (
          <blockquote className="border-l-2 border-edge pl-3 text-sm whitespace-pre-wrap">
            {asked}
          </blockquote>
        )}
      </div>
      {words.newerText === null || !isOpen ? null : (
        <Alert tone="warning">{words.newerText}</Alert>
      )}
      {decision.isTextOfEarlierCard && isOpen ? (
        <Alert tone="warning">
          {`${agentName} wrote a newer text after you began yours. Your text is below it.`}
        </Alert>
      ) : null}
      <div className="space-y-4 empty:hidden">
        {(text === null || decision.isTextOfEarlierCard) &&
        words.text !== "" ? (
          <p
            className={`border-l-2 border-accent bg-surface-subtle font-medium whitespace-pre-wrap ${isInPane ? "p-3 text-base" : "p-4 text-lg"}`}
          >
            {showHiddenCharacters(words.text)}
          </p>
        ) : null}
        {text === null ? null : (
          <div className="space-y-1">
            <Label htmlFor={textId}>
              {words.text === ""
                ? "Your text"
                : `Your text in place of the text of ${agentName}`}
            </Label>
            <Textarea
              ref={textRef}
              id={textId}
              value={text}
              readOnly={isLocked || !isOpen}
              className="field-sizing-content"
              onChange={(event) => decision.changeText(event.target.value)}
            />
            <p className="text-sm text-ink-muted">{words.afterTheChange}</p>
            {textWithMarks === text ? null : (
              <div className="space-y-1">
                <p className="text-sm">
                  This text has characters that nobody can see. Here they show
                  their number:
                </p>
                <p className="border-l-2 border-edge pl-3 text-sm whitespace-pre-wrap">
                  {textWithMarks}
                </p>
              </div>
            )}
          </div>
        )}
        {limits === null || text !== null ? null : (
          <p className="text-sm">{limits}</p>
        )}
      </div>
      <PendingAnswerFacts
        pending={pending}
        filesAddress={filesAddress}
        isChanged={text !== null}
        hasEnd={!isInPane}
      />
      {isOpen && isReadOnly ? (
        <p className="text-sm font-medium text-warning">
          {readOnlyTextOf(pending)}
        </p>
      ) : isOpen ? (
        <>
          {lastingYes.length === 0 ? null : (
            <div className="space-y-2">
              {lastingYes.map((choice) => (
                <Check
                  key={choice.always}
                  label={`Always answer ${choice.whom}`}
                  checked={always === choice.always}
                  disabled={isLocked || hasNewReaders}
                  onChange={(isOn) =>
                    decision.setAlways(isOn ? choice.always : undefined)
                  }
                />
              ))}
            </div>
          )}
          <div className="space-y-1 text-sm text-ink-muted">
            {always === undefined ? null : (
              <p>
                {agentName} then answers these questions without you. {endHere}
              </p>
            )}
            <p>{words.afterRefusal(decision.draft.refused?.code ?? null)}</p>
            {mayAskNoMore ? (
              <p>
                After “Send, and do not ask me again here”, {agentName} answers{" "}
                {reach} without you. {endHere}
              </p>
            ) : null}
          </div>
        </>
      ) : null}
      <span ref={seenEnd.endRef} aria-hidden="true" className="block h-0" />
    </div>
  );
  const foot = isOpen ? (
    <PendingAnswerFoot
      decision={decision}
      words={words}
      isInFoot={isInPane}
      canRefuse={!isReadOnly || pending.kind === "message"}
      isReadOnly={isReadOnly}
      seenEnd={seenEnd}
      mayAskNoMore={mayAskNoMore}
      onChangeText={() => {
        decision.changeText(words.text);
        requestAnimationFrame(() => textRef.current?.focus());
      }}
    />
  ) : (
    <div ref={resultRef} tabIndex={-1}>
      <Alert tone="info">{result ?? words.noLongerWaits}</Alert>
    </div>
  );
  return pane === undefined ? (
    <article
      aria-labelledby={titleId}
      data-testid="pending-answer"
      className="space-y-4 rounded-xl border border-edge bg-surface p-5"
    >
      {body}
      {foot}
    </article>
  ) : (
    pane.render(body, foot)
  );
}
