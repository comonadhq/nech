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
import type * as React from "react";
import { hasQuestionText } from "../../lib/new-question";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { TagListField } from "../chrome/tag-field";
import { DecisionNotice } from "../decision-notice";
import {
  Check,
  Choice,
  conversationOptions,
  TextField,
} from "../workspace-chrome";
import { useQuestionForm } from "./ask-question-form";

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
  const form = useQuestionForm({
    view,
    recipient,
    conversationId,
    firstChatId: conversationId ?? choices[0]?.id ?? "",
    onSent: (id) => {
      onCreated(id);
      onClose();
    },
  });
  const { draft, change, isBusy, isUnknown } = form;
  const isReadOnly = isBusy || isUnknown;
  const members =
    (conversationId ? view.activeConversation?.members : view.participants) ??
    [];

  return (
    <Dialog
      open
      closeOnOutsidePress={!hasQuestionText(draft)}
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
        <fieldset disabled={isReadOnly} className="min-w-0 space-y-3">
          {!recipient && !conversationId ? (
            <Choice
              label="Ask in conversation"
              options={choices}
              value={draft.conversationId}
              disabled={isReadOnly}
              onChange={(chatId) => change({ conversationId: chatId })}
            />
          ) : null}
          {!recipient ? (
            <Combobox<string>
              value={draft.participantId || null}
              onValueChange={(id) => change({ participantId: id ?? "" })}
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
                    .filter(
                      (p) => p.participantId !== view.viewer.participantId,
                    )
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
            value={draft.question}
            onChange={(question) => change({ question })}
          />
          <TextField
            label="Purpose"
            value={draft.purpose}
            onChange={(purpose) => change({ purpose })}
          />
          <TagListField
            label="Domains"
            list={draft.domains}
            onChange={(domains) => change({ domains })}
          />
          <Choice
            label="Persistence"
            value={draft.persistencePreference}
            options={["none", "thread", "personal", "shared"]}
            disabled={isReadOnly}
            onChange={(persistencePreference) =>
              change({ persistencePreference })
            }
          />
          <Check
            label="Request sources"
            checked={draft.sourcesRequested}
            onChange={(sourcesRequested) => change({ sourcesRequested })}
          />
          <Check
            label="Allow follow-up"
            checked={draft.followUpAllowed}
            onChange={(followUpAllowed) => change({ followUpAllowed })}
          />
        </fieldset>
        <DecisionNotice
          isUnknown={isUnknown}
          refusal={form.refusal}
          canSend={!isBusy}
          onSendAgain={form.sendAgain}
        />
        {form.goneText === null ? null : (
          <Alert className="flex flex-wrap items-center gap-2">
            {form.goneText}{" "}
            <Button variant="secondary" onClick={form.bringBack}>
              Bring back
            </Button>
          </Alert>
        )}
        <div className="flex flex-wrap gap-3">
          <Button
            disabled={
              isReadOnly ||
              !draft.participantId ||
              !draft.question.trim() ||
              !draft.purpose.trim()
            }
            onClick={form.send}
          >
            Send question
          </Button>
          <DialogClose>Close</DialogClose>
          {hasQuestionText(draft) ? (
            <Button variant="ghost" disabled={isBusy} onClick={form.discard}>
              Discard
            </Button>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
