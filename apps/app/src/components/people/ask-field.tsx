"use client";

import type { ParticipantProfileDto } from "@nech/contracts";
import {
  Alert,
  AlertDescription,
  CompactButton,
  Textarea,
  useSendKey,
} from "@nech/ui";
import { ArrowUp } from "lucide-react";
import * as React from "react";
import type { ItemMemory } from "../../lib/item-memory";
import { isSendPress } from "../../lib/send-key";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { DecisionNotice } from "../decision-notice";
import { useIsTouchScreen } from "../feed/use-touch-screen";
import { AskQuestion } from "../knowledge/ask-question-dialog";
import { useAsk } from "./ask-send";
import type { PeopleNews } from "./pane-props";
import type { ProfileDraft } from "./profile-draft";
import { findPersonName, type PaneKind } from "./profile-head";

const UNDER_THE_FIELD =
  "min-w-0 flex-1 text-xs text-ink-muted [overflow-wrap:anywhere]";

function describeAskReaders(
  kind: PaneKind,
  name: string,
  personName: string | undefined,
): string {
  if (kind !== "other_ai") return `This goes into your chat with ${name}.`;
  return personName === undefined
    ? `${name} can read this.`
    : `${name} and ${personName} can read this.`;
}

export function AskField({
  view,
  profile,
  kind,
  drafts,
  onNews,
}: {
  readonly view: WorkspaceShellView;
  readonly profile: ParticipantProfileDto;
  readonly kind: PaneKind;
  readonly drafts: ItemMemory<ProfileDraft>;
  readonly onNews: (news: PeopleNews) => void;
}): React.JSX.Element {
  const { displayName: name } = profile;
  const readersId = React.useId();
  const fieldRef = React.useRef<HTMLTextAreaElement>(null);
  const [sendKey] = useSendKey();
  const isTouch = useIsTouchScreen();
  const [hasOptions, setHasOptions] = React.useState(false);
  const { ask, send, tellSent, change, discard } = useAsk({
    view,
    recipient: profile,
    kind,
    drafts,
    onNews,
  });
  const isSending = ask.state === "sending";
  const isUnknown = ask.state === "unknown";

  return (
    <div className="grid min-w-0 basis-full gap-1 py-1">
      <form
        method="post"
        noValidate
        data-testid="ask-field"
        className="flex items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (isUnknown) return;
          fieldRef.current?.focus();
          void send();
        }}
      >
        <Textarea
          ref={fieldRef}
          name="question"
          rows={1}
          value={ask.text}
          readOnly={ask.state !== "typing"}
          aria-label={`Ask ${name} a question`}
          aria-describedby={readersId}
          placeholder={`Ask ${name} a question`}
          className="field-sizing-content max-h-18 min-h-(--nech-size-form) min-w-0 flex-1 resize-none px-2.5 py-1.25 touch:max-h-24 touch:py-2.5 touch:text-base"
          onChange={(event) => change(event.currentTarget.value)}
          onKeyDown={(event) => {
            const press = {
              key: event.key,
              shiftKey: event.shiftKey,
              altKey: event.altKey,
              metaKey: event.metaKey,
              ctrlKey: event.ctrlKey,
              isComposing: event.nativeEvent.isComposing,
              keyCode: event.keyCode,
            };
            if (!isSendPress(press, { sendKey, isTouch })) return;
            event.preventDefault();
            if (!event.repeat) event.currentTarget.form?.requestSubmit();
          }}
        />
        <CompactButton
          type="submit"
          size="bar-icon"
          variant="secondary"
          aria-label="Send the question"
          disabled={ask.state !== "typing"}
        >
          <ArrowUp aria-hidden="true" className="h-4 w-4" />
        </CompactButton>
      </form>
      <div className="flex items-center gap-2">
        <p id={readersId} className={isSending ? "sr-only" : UNDER_THE_FIELD}>
          {describeAskReaders(kind, name, findPersonName(view, profile))}
        </p>
        <p
          aria-live="polite"
          className={isSending ? UNDER_THE_FIELD : "sr-only"}
        >
          {isSending ? "Your question is on its way." : ""}
        </p>
        <CompactButton variant="ghost" onClick={() => setHasOptions(true)}>
          More options
        </CompactButton>
      </div>
      <DecisionNotice
        isUnknown={isUnknown}
        refusal={ask.refusal}
        canSend={!isSending}
        before={
          <CompactButton variant="ghost" size="form" onClick={discard}>
            Discard
          </CompactButton>
        }
        onSendAgain={() => void send()}
      >
        {isUnknown && ask.refusal !== null ? (
          <Alert tone="danger">
            <AlertDescription>{ask.refusal}</AlertDescription>
          </Alert>
        ) : null}
      </DecisionNotice>
      {hasOptions ? (
        <AskQuestion
          view={view}
          recipient={profile}
          onClose={() => setHasOptions(false)}
          onCreated={tellSent}
        />
      ) : null}
    </div>
  );
}
