"use client";

import type { ParticipantProfileDto } from "@nech/contracts";
import {
  Alert,
  Button,
  Combobox,
  ComboboxContent,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@nech/ui";
import { useMutation } from "@tanstack/react-query";
import * as React from "react";
import {
  isAmbiguousSubmissionStatus,
  resolveSubmissionKey,
  type PendingSubmissionKey,
} from "../../lib/m4-client-model";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import {
  Check,
  Choice,
  conversationOptions,
  MultiChoice,
  TextField,
} from "../workspace-chrome";
import { createDirectMessage, submitKnowledgeQuestion } from "./knowledge-api";

export interface AskQuestionProps {
  readonly view: WorkspaceShellView;
  readonly conversationId?: string | undefined;
  readonly recipient?: ParticipantProfileDto | undefined;
  readonly onCreated: (id: string) => void;
  readonly onClose: () => void;
}

export function AskQuestion({
  view,
  recipient,
  conversationId,
  onCreated,
  onClose,
}: AskQuestionProps): React.JSX.Element {
  const choices = conversationOptions(view);
  const [conversation, setConversation] = React.useState(
    conversationId ?? choices[0]?.id ?? "",
  );
  const [participant, setParticipant] = React.useState(
    recipient?.participantId ?? "",
  );
  const [question, setQuestion] = React.useState("");
  const [purpose, setPurpose] = React.useState("");
  const [domains, setDomains] = React.useState<readonly string[]>([]);
  const [sourcesRequested, setSources] = React.useState(true);
  const [followUpAllowed, setFollowUp] = React.useState(true);
  const [persistencePreference, setPreference] = React.useState("none");
  const [errorMessage, setErrorMessage] = React.useState("");

  const resolvedDmRef = React.useRef<{
    recipientId: string;
    conversationId: string;
  } | null>(null);
  const pendingKeyRef = React.useRef<PendingSubmissionKey | null>(null);

  const members =
    (conversationId ? view.activeConversation?.members : view.participants) ??
    [];

  const submitMutation = useMutation({
    mutationFn: async () => {
      let targetConversationId: string | null = conversation;
      if (recipient) {
        if (resolvedDmRef.current?.recipientId === recipient.participantId) {
          targetConversationId = resolvedDmRef.current.conversationId;
        } else {
          const dmResult = await createDirectMessage({
            workspaceSlug: view.workspace.slug,
            participantId: recipient.participantId,
          });
          if (!dmResult.ok) {
            return {
              ok: false as const,
              status: dmResult.status,
              message: dmResult.message,
              trackKey: false,
            };
          }
          targetConversationId = dmResult.data;
          resolvedDmRef.current = {
            recipientId: recipient.participantId,
            conversationId: dmResult.data,
          };
        }
      }
      if (!targetConversationId) {
        return {
          ok: false as const,
          status: 400,
          message: "Select a conversation first.",
          trackKey: false,
        };
      }
      const payload = {
        conversationId: targetConversationId,
        recipientParticipantId: participant,
        question,
        purpose,
        domains,
        sourcesRequested,
        followUpAllowed,
        persistencePreference,
      };
      const submission = resolveSubmissionKey(
        pendingKeyRef.current,
        JSON.stringify(payload),
        () => crypto.randomUUID(),
      );
      pendingKeyRef.current = submission;
      const result = await submitKnowledgeQuestion({
        workspaceSlug: view.workspace.slug,
        payload,
        idempotencyKey: submission.key,
      });
      if (result.ok) {
        pendingKeyRef.current = null;
        return { ok: true as const, id: result.data.request.id };
      }
      if (!isAmbiguousSubmissionStatus(result.status)) {
        pendingKeyRef.current = null;
      }
      return {
        ok: false as const,
        status: result.status,
        message: result.message,
        trackKey: true,
      };
    },
    onMutate: () => {
      setErrorMessage("");
    },
    onSuccess: (outcome) => {
      if (outcome.ok) {
        onCreated(outcome.id);
        onClose();
        return;
      }
      setErrorMessage(outcome.message);
    },
  });

  return (
    <Dialog
      open
      onOpenChange={(value) => {
        if (!value) onClose();
      }}
    >
      <DialogBackdrop />
      <DialogContent className="max-h-[90vh] space-y-3 overflow-y-auto">
        <DialogTitle>Ask question</DialogTitle>
        <DialogDescription>
          {recipient
            ? "Ask @" + recipient.handle + " in a direct message."
            : "Send a knowledge request to a conversation member."}
        </DialogDescription>
        {!recipient && !conversationId ? (
          <Choice
            label="Ask in conversation"
            options={choices}
            value={conversation}
            onChange={setConversation}
          />
        ) : null}
        {!recipient ? (
          <Combobox<string>
            value={participant || null}
            onValueChange={(id) => setParticipant(id ?? "")}
            itemToLabel={(id) =>
              members.find((p) => p.participantId === id)?.displayName ?? id
            }
          >
            <ComboboxInput
              aria-label="Recipient"
              placeholder="Find a recipient"
            />
            <ComboboxContent>
              <ComboboxList aria-label="Recipients">
                {members
                  .filter((p) => p.participantId !== view.viewer.participantId)
                  .map((p) => (
                    <ComboboxItem
                      key={p.participantId}
                      value={p.participantId}
                      label={p.displayName}
                    >
                      {p.displayName} · @{p.handle}
                    </ComboboxItem>
                  ))}
              </ComboboxList>
            </ComboboxContent>
          </Combobox>
        ) : null}
        <TextField
          label="Question"
          multiline
          value={question}
          onChange={setQuestion}
        />
        <TextField label="Purpose" value={purpose} onChange={setPurpose} />
        <MultiChoice label="Domains" values={domains} onChange={setDomains} />
        <Choice
          label="Persistence"
          value={persistencePreference}
          options={["none", "thread", "personal", "shared"]}
          onChange={setPreference}
        />
        <Check
          label="Request sources"
          checked={sourcesRequested}
          onChange={setSources}
        />
        <Check
          label="Allow follow-up"
          checked={followUpAllowed}
          onChange={setFollowUp}
        />
        {errorMessage ? <Alert tone="danger">{errorMessage}</Alert> : null}
        <div className="flex gap-3">
          <Button
            disabled={
              submitMutation.isPending ||
              !participant ||
              !question.trim() ||
              !purpose.trim()
            }
            onClick={() => void submitMutation.mutateAsync()}
          >
            Send question
          </Button>
          <DialogClose>Cancel</DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  );
}
