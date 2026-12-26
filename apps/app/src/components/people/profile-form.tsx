"use client";

import { topicLabel } from "@nech/contracts";
import { Alert, AlertDescription, CompactButton } from "@nech/ui";
import * as React from "react";
import { showStoredText } from "../../lib/approval-text";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { OwnerChangeDialog } from "../agents/owner-change-dialog";
import { TagField } from "../chrome/tag-field";
import { DecisionNotice } from "../decision-notice";
import { FormText } from "../work/new-work-fields";
import { Choice } from "../workspace-chrome";
import {
  describeSavedValue,
  isBusy,
  isLocked,
  MAX_TAGS,
  type ProfileField,
  type ProfileFormDraft,
  type TagName,
} from "./profile-draft";
import type { ProfileFormState } from "./profile-save";

export const FIRST_FIELD = "input:not([type=hidden]), textarea";
const NOBODY = "nobody";
const SOMEBODY_WHO_LEFT = "Somebody who left";

type FormProps = Pick<
  ProfileFormState,
  "isSelf" | "problem" | "change" | "type" | "endTyping" | "takeSaved"
> & {
  readonly draft: ProfileFormDraft;
  readonly view: WorkspaceShellView;
};

function OwnerField({
  draft: { observed, edited },
  view,
  isDisabled,
  onChange,
}: Pick<FormProps, "draft" | "view"> & {
  readonly isDisabled: boolean;
  readonly onChange: (ownerParticipantId: string | null) => void;
}): React.JSX.Element {
  const people = view.participants
    .filter(({ kind }) => kind === "human")
    .map(({ participantId, displayName, handle }) => ({
      id: participantId,
      label: `${displayName}, @${handle}`,
    }));
  const present = observed.ownerParticipantId;
  const hasLeft = present !== null && people.every(({ id }) => id !== present);
  return (
    <Choice
      label="It belongs to"
      value={edited.ownerParticipantId ?? NOBODY}
      options={[
        ...people,
        ...(hasLeft ? [{ id: present, label: SOMEBODY_WHO_LEFT }] : []),
        { id: NOBODY, label: "Nobody" },
      ]}
      disabled={isDisabled}
      onChange={(id) => onChange(id === NOBODY ? null : id)}
    />
  );
}

export function ProfileForm({
  formId,
  onSubmit,
  ...form
}: FormProps & {
  readonly formId: string;
  readonly onSubmit: () => void;
}): React.JSX.Element {
  const { draft, view, isSelf, problem, change, takeSaved } = form;
  const { observed, edited, undecided } = draft;
  const isReadOnly = isLocked(draft);
  const name = observed.displayName;
  const problemOf = (field: ProfileField) =>
    problem?.field === field ? problem.text : null;
  const tagsOf = (field: TagName) => ({
    tags: edited[field],
    typed: draft.typed[field],
    limit: MAX_TAGS,
    problem: problemOf(field),
    onChange: (tags: readonly string[]) => change({ [field]: tags }),
    onType: (text: string) => form.type(field, text),
    onEndTyping: () => form.endTyping(field),
  });
  const nameOf = (id: string) =>
    view.participants.find(({ participantId }) => participantId === id)
      ?.displayName ?? SOMEBODY_WHO_LEFT;
  const savedNow = (field: ProfileField) =>
    undecided.includes(field) ? (
      <div className="flex flex-wrap items-center gap-2 text-warning">
        <p className="min-w-0 flex-1 [overflow-wrap:anywhere]">
          Saved a moment ago:{" "}
          {showStoredText(describeSavedValue(field, observed, nameOf))}
        </p>
        <CompactButton
          type="button"
          variant="secondary"
          size="form"
          onClick={() => takeSaved(field)}
        >
          Take this
        </CompactButton>
      </div>
    ) : null;

  return (
    <form
      id={formId}
      method="post"
      noValidate
      data-testid="profile-form"
      className="mt-4 grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      {draft.form === "name" ? (
        <>
          <FormText
            name="displayName"
            label="Name"
            value={edited.displayName}
            problem={problemOf("displayName")}
            isReadOnly={isReadOnly}
            onChange={(displayName) => change({ displayName })}
          />
          {savedNow("displayName")}
          <p className="text-ink-secondary">
            Everybody here sees the new name. To mention it, they still write @
            {observed.handle}.
          </p>
        </>
      ) : (
        <>
          {isSelf ? (
            <FormText
              name="handle"
              label="Your name after the @"
              value={edited.handle}
              problem={problemOf("handle")}
              isReadOnly={isReadOnly}
              onChange={(handle) => change({ handle })}
            />
          ) : null}
          {savedNow("handle")}
          <FormText
            name="description"
            label={
              isSelf
                ? "What can others ask you about?"
                : `What can others ask ${name} about?`
            }
            rows={3}
            value={edited.description ?? ""}
            problem={problemOf("description")}
            isReadOnly={isReadOnly}
            onChange={(description) => change({ description })}
          />
          {savedNow("description")}
          <fieldset disabled={isReadOnly} className="grid min-w-0 gap-4">
            <TagField
              {...tagsOf("knowledgeDomains")}
              label="Topics"
              placeholder="Type a topic and press Enter"
              nameOf={topicLabel}
            />
            {savedNow("knowledgeDomains")}
            <TagField
              {...tagsOf("capabilities")}
              label="Skills that a task can ask for"
              placeholder="Type a skill and press Enter"
            />
            {savedNow("capabilities")}
          </fieldset>
          {isSelf ? null : (
            <OwnerField
              draft={draft}
              view={view}
              isDisabled={isReadOnly}
              onChange={(ownerParticipantId) => change({ ownerParticipantId })}
            />
          )}
          {savedNow("ownerParticipantId")}
        </>
      )}
    </form>
  );
}

function describeProgress({ save }: ProfileFormDraft): string {
  switch (save.kind) {
    case "saving":
      return "This is on its way.";
    case "checking":
      return "Nech checks if your changes are saved.";
    case "unknown":
      return "Save again first.";
    case "changed":
      return "Load the new one first.";
    case "typing":
    case "refused":
      return "";
    default: {
      const unhandled: never = save;
      return unhandled;
    }
  }
}

function useFocusInForm(formId: string, shown: string): void {
  const before = React.useRef(shown);
  React.useEffect(() => {
    if (before.current === shown) return;
    before.current = shown;
    if (document.activeElement === document.body)
      document
        .getElementById(formId)
        ?.querySelector<HTMLElement>(FIRST_FIELD)
        ?.focus();
  }, [formId, shown]);
}

export function ProfileFormFoot({
  formId,
  form: { problem, ownerChange, save, loadNew, discard },
  draft,
  isConfirming,
  onStopConfirming,
}: {
  readonly formId: string;
  readonly form: ProfileFormState;
  readonly draft: ProfileFormDraft;
  readonly isConfirming: boolean;
  readonly onStopConfirming: () => void;
}): React.JSX.Element {
  const readinessId = React.useId();
  const isWaiting = isBusy(draft);
  const mayLoad = draft.save.kind === "changed";
  useFocusInForm(formId, [draft.save.kind, ...draft.undecided].join(" "));
  return (
    <div className="grid min-w-0 basis-full gap-2 py-2">
      <p
        id={readinessId}
        aria-live="polite"
        className="text-ink-secondary empty:sr-only"
      >
        {describeProgress(draft) || (problem?.text ?? "")}
      </p>
      <div className="flex flex-wrap gap-2">
        <CompactButton
          type="submit"
          form={formId}
          size="form"
          aria-describedby={readinessId}
          disabled={isLocked(draft) || mayLoad}
        >
          Save
        </CompactButton>
        <CompactButton
          type="button"
          variant="ghost"
          size="form"
          disabled={isWaiting}
          onClick={() => void discard()}
        >
          Discard
        </CompactButton>
      </div>
      <DecisionNotice
        isUnknown={draft.save.kind === "unknown"}
        refusal={draft.save.kind === "refused" ? draft.save.text : null}
        canSend={!isWaiting}
        again="Save again"
        otherNews={draft.save.kind === "changed" ? draft.save.text : null}
        onSendAgain={() => void save()}
      >
        {draft.save.kind === "changed" ? (
          <Alert tone="warning" className="grid justify-items-start gap-2">
            <AlertDescription>{draft.save.text}</AlertDescription>
            <CompactButton
              type="button"
              variant="secondary"
              size="form"
              onClick={() => void loadNew()}
            >
              Load the new one
            </CompactButton>
          </Alert>
        ) : null}
      </DecisionNotice>
      <OwnerChangeDialog
        preview={isConfirming ? ownerChange : null}
        busy={isWaiting}
        onCancel={onStopConfirming}
        onConfirm={() => {
          onStopConfirming();
          void save();
        }}
      />
    </div>
  );
}
