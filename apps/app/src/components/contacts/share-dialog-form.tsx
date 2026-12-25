"use client";

import {
  Alert,
  AlertDescription,
  Button,
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
  DialogClose,
  Field,
  FieldLabel,
  Input,
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
  Textarea,
} from "@nech/ui";
import { ChevronDown } from "lucide-react";
import type * as React from "react";
import {
  MAX_NOTE_CODE_POINTS,
  MAX_SELECTED_ROOTS,
  MAX_TOPIC_CODE_POINTS,
} from "../../lib/contacts-model";
import { Check, Choice } from "../workspace-chrome";
import {
  describeGuestView,
  describeShareScope,
  extraScopesFor,
  isShareExpiryOption,
  isShareMode,
  SHARE_EXPIRY_OPTIONS,
  SHARE_MODE_LABELS,
  type ShareAccess,
  type ShareForm,
  type ShareMode,
  type ShareThreadFacts,
  type ShareThreadRoot,
} from "./share-model";

type ShareAnswers = "ask" | "alone";

export interface ShareChannelOption {
  readonly conversationId: string;
  readonly name: string;
}

export interface ShareDialogFormProps {
  readonly form: ShareForm;
  readonly channels: readonly ShareChannelOption[];
  readonly thread: ShareThreadFacts | undefined;
  readonly threadRoots: readonly ShareThreadRoot[];
  readonly busy: boolean;
  readonly canCreate: boolean;
  readonly onChange: (form: ShareForm) => void;
  readonly onSubmit: (event: React.FormEvent<HTMLFormElement>) => Promise<void>;
}

function toggled<T>(items: readonly T[], item: T, on: boolean): readonly T[] {
  return on ? [...items, item] : items.filter((current) => current !== item);
}

function isTooLong(text: string, limit: number): boolean {
  return [...text.trim()].length > limit;
}

function LengthLimit({
  id,
  text,
  limit,
}: {
  readonly id: string;
  readonly text: string;
  readonly limit: number;
}): React.JSX.Element {
  return (
    <p id={id} aria-live="polite" className="text-xs font-medium text-danger">
      {isTooLong(text, limit) ? `Use ${limit} characters or fewer.` : null}
    </p>
  );
}

export function ShareDialogForm({
  form,
  channels,
  thread,
  threadRoots,
  busy,
  canCreate,
  onChange,
  onSubmit,
}: ShareDialogFormProps): React.JSX.Element {
  const hasRoots = threadRoots.length > 0;
  const modes: readonly ShareMode[] = [
    ...(thread !== undefined || hasRoots ? (["existing_thread"] as const) : []),
    "new_thread",
    "channel_new",
    ...(hasRoots ? (["selected_threads"] as const) : []),
    "channel_all",
  ];
  const change = (next: Partial<ShareForm>) => onChange({ ...form, ...next });

  return (
    <form
      method="post"
      className="mt-4 space-y-4"
      onSubmit={(event) => void onSubmit(event)}
    >
      {channels.length > 1 ? (
        <Choice
          label="Channel"
          value={form.conversationId}
          disabled={busy}
          options={channels.map((channel) => ({
            id: channel.conversationId,
            label: `#${channel.name}`,
          }))}
          onChange={(conversationId) => change({ conversationId })}
        />
      ) : null}

      <div className="space-y-2">
        <Choice
          label="What the guest sees"
          value={form.mode}
          disabled={busy}
          options={modes.map((mode) => ({
            id: mode,
            label:
              mode === "existing_thread" && thread !== undefined
                ? "This Thread"
                : SHARE_MODE_LABELS[mode],
          }))}
          onChange={(mode) => {
            if (isShareMode(mode)) change({ mode });
          }}
        />
        {form.mode === "new_thread" ? (
          <Field name="topic">
            <FieldLabel htmlFor="share-topic">
              First message of the new Thread
            </FieldLabel>
            <Input
              id="share-topic"
              data-testid="share-topic-input"
              aria-describedby="share-topic-limit"
              aria-invalid={isTooLong(form.topic, MAX_TOPIC_CODE_POINTS)}
              disabled={busy}
              value={form.topic}
              placeholder="Plan the move to the new API"
              onChange={(event) => change({ topic: event.target.value })}
            />
            <LengthLimit
              id="share-topic-limit"
              text={form.topic}
              limit={MAX_TOPIC_CODE_POINTS}
            />
          </Field>
        ) : null}
        {form.mode === "existing_thread" && thread === undefined ? (
          <Choice
            label="Thread"
            value={form.pinnedThreadRootId}
            disabled={busy}
            options={threadRoots}
            onChange={(pinnedThreadRootId) => change({ pinnedThreadRootId })}
          />
        ) : null}
        {form.mode === "selected_threads" ? (
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">
              Select 1 to {MAX_SELECTED_ROOTS} Threads
            </legend>
            <div className="max-h-40 space-y-2 overflow-y-auto">
              {threadRoots.map((root) => (
                <Check
                  key={root.id}
                  label={root.label}
                  checked={form.selectedRootIds.includes(root.id)}
                  disabled={busy}
                  onChange={(on) =>
                    change({
                      selectedRootIds: toggled(
                        form.selectedRootIds,
                        root.id,
                        on,
                      ),
                    })
                  }
                />
              ))}
            </div>
          </fieldset>
        ) : null}
        <p
          aria-live="polite"
          data-testid="share-guest-view"
          className="text-sm text-ink-secondary"
        >
          {describeGuestView(form, thread)}
        </p>
      </div>

      <fieldset className="space-y-1">
        <legend className="text-sm font-medium">What the guest can do</legend>
        <SegmentedControl<ShareAccess>
          aria-label="What the guest can do"
          value={form.access}
          disabled={busy}
          onValueChange={(access) => {
            if (access !== null) change({ access });
          }}
        >
          <SegmentedControlIndicator />
          <SegmentedControlItem value="read">Read</SegmentedControlItem>
          <SegmentedControlItem value="reply">
            Read and reply
          </SegmentedControlItem>
        </SegmentedControl>
      </fieldset>

      <fieldset className="space-y-1">
        <legend className="text-sm font-medium">
          May your AIs answer there by themselves?
        </legend>
        <SegmentedControl<ShareAnswers>
          aria-label="May your AIs answer there by themselves?"
          value={form.aisAnswerAlone ? "alone" : "ask"}
          disabled={busy}
          onValueChange={(answers) => {
            if (answers !== null)
              change({ aisAnswerAlone: answers === "alone" });
          }}
        >
          <SegmentedControlIndicator />
          <SegmentedControlItem value="ask">Ask me first</SegmentedControlItem>
          <SegmentedControlItem value="alone">
            By themselves
          </SegmentedControlItem>
        </SegmentedControl>
        {form.aisAnswerAlone ? (
          <p className="text-xs text-ink-muted">
            This counts for your AIs that are in this chat when the guest joins.
            You can end it on the page of each AI.
          </p>
        ) : null}
      </fieldset>

      <div className="space-y-1">
        <Choice
          label="The access ends after"
          value={form.expiresInSeconds}
          disabled={busy}
          options={SHARE_EXPIRY_OPTIONS}
          onChange={(expiresInSeconds) => {
            if (isShareExpiryOption(expiresInSeconds))
              change({ expiresInSeconds });
          }}
        />
        <p className="text-xs text-ink-muted">
          The time starts when you create the link.
        </p>
      </div>

      <Check
        label="You let the guest in by hand"
        checked={form.requireApproval}
        disabled={busy}
        onChange={(requireApproval) => change({ requireApproval })}
      />
      {form.requireApproval ? null : (
        <Alert tone="warning" data-testid="share-approval-warning">
          <AlertDescription>
            The first person who joins with the link is in at once.
          </AlertDescription>
        </Alert>
      )}

      <Collapsible>
        <CollapsibleTrigger>
          <span>More options</span>
          <ChevronDown className="h-4 w-4" aria-hidden="true" />
        </CollapsibleTrigger>
        <CollapsiblePanel className="space-y-4 pt-2">
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">More rights</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {extraScopesFor(form.access).map((scope) => (
                <Check
                  key={scope}
                  label={describeShareScope(scope)}
                  checked={form.extraScopes.includes(scope)}
                  disabled={busy}
                  onChange={(on) =>
                    change({
                      extraScopes: toggled(form.extraScopes, scope, on),
                    })
                  }
                />
              ))}
            </div>
          </fieldset>
          <Field name="note">
            <FieldLabel htmlFor="share-note">
              Note for your team (optional)
            </FieldLabel>
            <Textarea
              id="share-note"
              aria-describedby="share-note-limit"
              aria-invalid={isTooLong(form.note, MAX_NOTE_CODE_POINTS)}
              rows={2}
              disabled={busy}
              value={form.note}
              onChange={(event) => change({ note: event.target.value })}
            />
            <LengthLimit
              id="share-note-limit"
              text={form.note}
              limit={MAX_NOTE_CODE_POINTS}
            />
          </Field>
        </CollapsiblePanel>
      </Collapsible>

      <div className="flex flex-wrap justify-end gap-2">
        <DialogClose disabled={busy}>Close</DialogClose>
        <Button
          type="submit"
          variant="primary"
          data-testid="share-submit"
          disabled={!canCreate || busy}
        >
          Create link
        </Button>
      </div>
    </form>
  );
}
