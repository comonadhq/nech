"use client";

import type { DecidePendingAnswerInputDto } from "@nech/contracts";
import { Alert, Button } from "@nech/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as React from "react";
import {
  isAmbiguousSubmissionStatus,
  resolveSubmissionKey,
  type PendingSubmissionKey,
} from "../../lib/m4-client-model";
import { formatUtcDateTime } from "../../lib/shared";
import { useOptionalWorkspaceId } from "../providers";
import { Check, TextField, useWorkspaceEvent } from "../workspace-chrome";
import {
  chatOf,
  isHidden,
  nameOf,
  reachInChat,
  readersOf,
  sourceTitle,
  textThatGoesOut,
  type PendingAnswer,
} from "./pending-answer-text";
import {
  fetchPendingAnswers,
  submitAnswerDecision,
} from "./pending-answers-api";

interface WorkspaceName {
  readonly slug: string;
  readonly name: string;
}

function PendingAnswerCard({
  item,
  workspace,
  onDecided,
  onStale,
}: {
  readonly item: PendingAnswer;
  readonly workspace: WorkspaceName;
  readonly onDecided: () => void;
  readonly onStale: () => void;
}): React.JSX.Element {
  const [draft, setDraft] = React.useState<string | null>(null);
  const [always, setAlways] =
    React.useState<DecidePendingAnswerInputDto["always"]>();
  const [refusal, setRefusal] = React.useState("");
  const keyRef = React.useRef<PendingSubmissionKey | null>(null);
  const agentName = item.agent.displayName;
  const workspaceName = workspace.name;
  const hidden = item.sources.filter(isHidden);

  const decision = useMutation({
    mutationFn: async (choice: DecidePendingAnswerInputDto["decision"]) => {
      const body = {
        pendingAnswerId: item.id,
        seenKey: item.seenKey,
        decision: choice,
        ...(choice === "send" && draft !== null
          ? { answer: draft.trim() }
          : {}),
        ...(choice === "send" && always !== undefined ? { always } : {}),
      };
      const submission = resolveSubmissionKey(
        keyRef.current,
        JSON.stringify(body),
        () => crypto.randomUUID(),
      );
      keyRef.current = submission;
      const result = await submitAnswerDecision(workspace.slug, {
        ...body,
        idempotencyKey: submission.key,
      });
      if (result.ok || !isAmbiguousSubmissionStatus(result.status))
        keyRef.current = null;
      return result;
    },
    onMutate: () => setRefusal(""),
    onSuccess: (result) => {
      if (result.ok) {
        onDecided();
        return;
      }
      setRefusal(result.message);
      if (result.status === 409) onStale();
    },
  });

  return (
    <article
      aria-label={`Answer of ${agentName} to ${nameOf(item.asker)}`}
      data-testid="pending-answer"
      className="space-y-4 rounded-xl border border-edge bg-surface p-5"
    >
      <div className="space-y-1">
        <p className="text-sm text-ink-muted">
          {nameOf(item.asker)} asks in {chatOf(item.chat)}
        </p>
        <h3 className="font-medium">{item.question}</h3>
        <p className="text-sm">{item.purpose}</p>
      </div>
      {draft === null ? (
        <p className="border-l-2 border-accent bg-surface-subtle p-4 text-lg font-medium whitespace-pre-wrap break-words">
          {textThatGoesOut(item)}
        </p>
      ) : (
        <div className="space-y-1">
          <TextField
            label={`Your text in place of the text of ${agentName}`}
            multiline
            value={draft}
            onChange={setDraft}
          />
          <p className="text-sm text-ink-muted">
            Only this text goes out. The sources stay with you.
          </p>
        </div>
      )}
      <dl className="grid gap-x-4 gap-y-2 sm:grid-cols-[6rem_1fr]">
        <dt className="text-sm text-ink-muted">Read by</dt>
        <dd>{readersOf(item)}</dd>
        {hidden.length > 0 && draft === null ? (
          <>
            <dt className="text-sm text-ink-muted">Not shown</dt>
            <dd>{hidden.map(sourceTitle).join(", ")}</dd>
          </>
        ) : null}
        <dt className="text-sm text-ink-muted">Source</dt>
        <dd className="space-y-2">
          {item.sources.length === 0 ? (
            <p>{agentName} named no source</p>
          ) : (
            item.sources.map((source, index) => (
              <div key={index} className="break-words">
                <p>{sourceTitle(source)}</p>
                {source.kind === "message" && source.quote !== null ? (
                  <blockquote className="border-l-2 border-edge pl-3 text-sm">
                    {source.quote}
                  </blockquote>
                ) : null}
              </div>
            ))
          )}
        </dd>
        <dt className="text-sm text-ink-muted">Ends</dt>
        <dd>{formatUtcDateTime(item.expiresAt)} UTC</dd>
      </dl>
      <div className="space-y-2">
        <Check
          label={`Always answer ${reachInChat(item, workspaceName)}`}
          checked={always === "chat"}
          disabled={decision.isPending}
          onChange={(isOn) => setAlways(isOn ? "chat" : undefined)}
        />
        {item.mayPermitWorkspace ? (
          <Check
            label={`Always answer everybody in ${workspaceName}`}
            checked={always === "workspace"}
            disabled={decision.isPending}
            onChange={(isOn) => setAlways(isOn ? "workspace" : undefined)}
          />
        ) : null}
        {always === undefined ? null : (
          <p className="text-sm text-ink-muted">
            {agentName} then answers these questions without you. You can end
            this on the page of {agentName}.
          </p>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          disabled={decision.isPending || draft?.trim() === ""}
          onClick={() => decision.mutate("send")}
        >
          Send answer
        </Button>
        <Button
          variant="secondary"
          disabled={decision.isPending}
          onClick={() =>
            setDraft(draft === null ? textThatGoesOut(item) : null)
          }
        >
          {draft === null ? "Change it" : "Undo the change"}
        </Button>
        <Button
          variant="ghost"
          disabled={decision.isPending}
          onClick={() => decision.mutate("refuse")}
        >
          Do not send
        </Button>
      </div>
      <p className="text-sm text-ink-muted">
        Nech holds the answers of {agentName} to questions. {agentName} only
        promises to ask you before its other messages and files.
      </p>
      {refusal ? <Alert tone="danger">{refusal}</Alert> : null}
    </article>
  );
}

export function PendingAnswers({
  workspace,
  onDecided,
}: {
  readonly workspace: WorkspaceName;
  readonly onDecided: () => void;
}): React.JSX.Element | null {
  const client = useQueryClient();
  const queryKey = [
    "pending-answers",
    useOptionalWorkspaceId() ?? workspace.slug,
  ];
  const query = useQuery({
    queryKey,
    retry: false,
    queryFn: ({ signal }) => fetchPendingAnswers(workspace.slug, signal),
  });
  const refresh = () => void client.invalidateQueries({ queryKey });
  useWorkspaceEvent(["knowledge"], refresh);

  if (query.isError) return <Alert tone="danger">{query.error.message}</Alert>;
  const items = query.data?.items ?? [];
  if (items.length === 0) return null;
  return (
    <section aria-label="Needs your yes" className="space-y-3">
      <h2 className="text-lg font-semibold">
        Needs your yes · {items.length}
        {query.data?.hasMore ? "+" : ""}
      </h2>
      {items.map((item) => (
        <PendingAnswerCard
          key={`${item.id}:${item.seenKey}`}
          item={item}
          workspace={workspace}
          onDecided={() => {
            refresh();
            onDecided();
          }}
          onStale={refresh}
        />
      ))}
    </section>
  );
}
