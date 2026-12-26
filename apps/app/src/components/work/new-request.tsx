"use client";

import { SegmentedControl, SegmentedControlItem } from "@nech/ui";
import { ClipboardList } from "lucide-react";
import * as React from "react";
import type { NotDecided } from "../../lib/decision-news";
import {
  buildRequestMessage,
  EMPTY_REQUEST,
  findRequestProblems,
  MAX_CAPABILITIES,
  pickChat,
  REQUEST_ENDS,
} from "../../lib/new-work";
import { findReaders } from "../../lib/question-readers";
import type { WorkFilters } from "../../lib/work-address";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { TagListField } from "../chrome/tag-field";
import type { DecisionStore } from "../home/decision-store";
import { useReadersCheck } from "../people/use-readers-check";
import { submitRequestCreate } from "../requests/requests-api";
import { Check, Choice } from "../workspace-chrome";
import {
  ChatField,
  FormText,
  PersonField,
  ReadersLine,
} from "./new-work-fields";
import { NewWorkPane } from "./new-work-pane";
import { useNewWork, type CreateWork } from "./use-new-work";
import {
  useChatChoices,
  usePersonChoices,
  useReaders,
} from "./use-new-work-choices";

const createRequest: CreateWork = async (send) => {
  const result = await submitRequestCreate(send);
  return result.ok ? { ok: true, itemId: result.request.id } : result;
};

export function NewRequest({
  view,
  filters,
  store,
  onClose,
  onSent,
  onNotSent,
  onDiscarded,
}: {
  readonly view: WorkspaceShellView;
  readonly filters: Pick<WorkFilters, "chat" | "holder">;
  readonly store: DecisionStore;
  readonly onClose: () => void;
  readonly onSent: (itemId: string, title: string) => void;
  readonly onNotSent: (news: NotDecided) => void;
  readonly onDiscarded: (bringBack: () => boolean) => void;
}): React.JSX.Element {
  const whoId = React.useId();
  const viewerId = view.viewer.participantId;
  const { chat: chatId, holder } = filters;
  const empty = React.useMemo(
    () => ({
      ...EMPTY_REQUEST,
      chatId,
      personId: holder === viewerId ? null : holder,
    }),
    [chatId, holder, viewerId],
  );
  const work = useNewWork({
    memory: store.newRequests,
    draftId: "new",
    empty,
    workspaceSlug: view.workspace.slug,
    create: createRequest,
    beforeSend: (isAgain) => checkReaders(isAgain),
    onSent,
    onNotSent,
    onDiscarded,
  });
  const { change } = work;
  const directory = usePersonChoices(view);
  const person =
    directory.people?.find(({ id }) => id === work.draft.personId) ?? null;
  const draft = { ...work.draft, personId: person?.id ?? null };
  const checkReaders = useReadersCheck({
    view,
    participantId: person?.id ?? "",
    named:
      person === null || draft.isForAnyone
        ? null
        : findReaders(view, {
            ...person.party,
            ownerParticipantId: person.party.directory?.ownerParticipantId,
          }),
    thing: "your request",
  });
  const choices = useChatChoices(view, person, draft.isForAnyone);
  const chat = pickChat(choices.chats ?? [], draft.chatId);
  const readers = useReaders(view, chat, person, directory.people);
  const isReadOnly = work.isBusy || work.isUnknown;

  return (
    <NewWorkPane
      kind="New request"
      icon={<ClipboardList aria-hidden="true" className="h-4 w-4" />}
      question="What do you need?"
      sendLabel="Send request"
      work={work}
      findProblems={() => findRequestProblems(draft, chat)}
      onSend={() => {
        if (chat !== null)
          work.send(buildRequestMessage(draft, chat), draft.title.trim());
      }}
      onClose={onClose}
    >
      {(problemOf) => (
        <>
          <FormText
            name="title"
            label="Task"
            value={draft.title}
            problem={problemOf("title")}
            isReadOnly={isReadOnly}
            onChange={(title) => change({ title })}
          />
          <FormText
            name="details"
            label="Details"
            rows={4}
            value={draft.details}
            problem={problemOf("details")}
            isReadOnly={isReadOnly}
            onChange={(details) => change({ details })}
          />
          <div className="grid gap-2">
            <p id={whoId} className="text-sm leading-none font-medium">
              Who does it
            </p>
            <SegmentedControl<"one" | "anyone">
              density="bar"
              className="justify-self-start"
              aria-labelledby={whoId}
              value={draft.isForAnyone ? "anyone" : "one"}
              disabled={isReadOnly}
              onValueChange={(who) => {
                if (who !== null) change({ isForAnyone: who === "anyone" });
              }}
            >
              <SegmentedControlItem value="one">
                One person or AI
              </SegmentedControlItem>
              <SegmentedControlItem value="anyone">
                The first one who can
              </SegmentedControlItem>
            </SegmentedControl>
            {draft.isForAnyone ? (
              <TagListField
                name="capabilities"
                label="What they must know, if anything"
                limit={MAX_CAPABILITIES}
                list={{
                  tags: draft.capabilities,
                  typed: draft.typedCapability,
                }}
                problem={problemOf("capabilities")}
                onChange={({ tags, typed }) =>
                  change({ capabilities: tags, typedCapability: typed })
                }
              />
            ) : (
              <PersonField
                label="Name of the person or AI"
                isLabelShown={false}
                people={directory.people}
                person={person}
                problem={problemOf("person")}
                failure={directory.error}
                isReadOnly={isReadOnly}
                onRetry={() => void directory.refresh()}
                onChange={(personId) => change({ personId })}
              />
            )}
          </div>
          <div className="grid grid-cols-2 gap-3 *:min-w-0">
            <div>
              <ChatField
                chats={choices.chats}
                chat={chat}
                hasPerson={person !== null}
                hasFailed={choices.hasFailed}
                isReadOnly={isReadOnly}
                onRetry={choices.refresh}
                onChange={(chosenId) => change({ chatId: chosenId })}
              />
            </div>
            <div>
              <Choice
                label="Ends"
                value={String(draft.endsInSeconds)}
                options={REQUEST_ENDS}
                disabled={isReadOnly}
                onChange={(seconds) =>
                  change({ endsInSeconds: Number(seconds) })
                }
              />
            </div>
          </div>
          <Check
            label="You check the result before it is finished"
            checked={draft.isChecked}
            disabled={isReadOnly}
            onChange={(isChecked) => change({ isChecked })}
          />
          <ReadersLine chat={chat} readers={readers} viewerId={viewerId} />
        </>
      )}
    </NewWorkPane>
  );
}
