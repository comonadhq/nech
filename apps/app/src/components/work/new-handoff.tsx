"use client";

import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@nech/ui";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, Redo2 } from "lucide-react";
import * as React from "react";
import type { NotDecided } from "../../lib/decision-news";
import {
  buildHandoffMessage,
  describeLink,
  EMPTY_HANDOFF,
  findHandoffProblems,
  hasMoreThanNeeded,
  isInMore,
  listFactsFor,
  readExpectedResult,
  readGoal,
  startFromHandoff,
  startFromRequest,
  withoutLink,
  type NewHandoffDraft,
} from "../../lib/new-handoff";
import { pickChat } from "../../lib/new-work";
import { findReaders } from "../../lib/question-readers";
import type { OpenTask, WorkFilters } from "../../lib/work-address";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import type { DecisionStore } from "../home/decision-store";
import { submitHandoffCreate } from "../handoffs/handoffs-api";
import { DetailFailure } from "../list-page/detail-states";
import { PaneFrame } from "../list-page/pane-frame";
import { useReadersCheck } from "../people/use-readers-check";
import { useOptionalWorkspaceId } from "../providers";
import { GoesWithIt } from "./goes-with-it";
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
  useChatMembers,
  usePersonChoices,
  useReaders,
} from "./use-new-work-choices";
import { toLinkedWork, useOwnTasks } from "./use-own-tasks";
import { repairFacts } from "./use-things-to-add";
import { WorkNameField } from "./work-name-field";
import { readWorkItem } from "./use-work-item";

const KIND = "Pass work on";
const ICON = <Redo2 aria-hidden="true" className="h-4 w-4" />;

interface NewHandoffProps {
  readonly view: WorkspaceShellView;
  readonly filters: Pick<WorkFilters, "chat" | "holder">;
  readonly store: DecisionStore;
  readonly onClose: () => void;
  readonly onSent: (itemId: string, title: string) => void;
  readonly onNotSent: (news: NotDecided) => void;
  readonly onDiscarded: (bringBack: () => boolean) => void;
}

const createHandoff: CreateWork = async (send) => {
  const result = await submitHandoffCreate(send);
  return result.ok ? { ok: true, itemId: result.handoff.id } : result;
};

function HandoffForm({
  view,
  empty,
  draftId,
  store,
  onClose,
  onSent,
  onNotSent,
  onDiscarded,
}: Omit<NewHandoffProps, "filters"> & {
  readonly empty: NewHandoffDraft;
  readonly draftId: string;
}): React.JSX.Element {
  const workspaceSlug = view.workspace.slug;
  const viewerId = view.viewer.participantId;
  const work = useNewWork({
    memory: store.newHandoffs,
    draftId,
    empty,
    workspaceSlug,
    create: createHandoff,
    beforeSend: (isAgain) => checkReaders(isAgain),
    repair: (raw, broken) => repairFacts(workspaceSlug, raw, broken),
    onSent,
    onNotSent,
    onDiscarded,
  });
  const { change } = work;
  const linked = work.draft.work;
  const tasks = useOwnTasks(view);
  const directory = usePersonChoices(view);
  const person =
    directory.people?.find(({ id }) => id === work.draft.personId) ?? null;
  const checkReaders = useReadersCheck({
    view,
    participantId: person?.id ?? "",
    named:
      person === null
        ? null
        : findReaders(view, {
            ...person.party,
            ownerParticipantId: person.party.directory?.ownerParticipantId,
          }),
    thing: "this work",
  });
  const choices = useChatChoices(view, person, false);
  const inLinkedChat = useChatMembers(view, linked?.chat.id ?? null);
  const isInLinkedChat =
    person === null ||
    inLinkedChat.members?.some(
      ({ participantId }) => participantId === person.id,
    );
  const link = isInLinkedChat === false ? null : linked;
  const chat =
    link === null
      ? pickChat(choices.chats ?? [], work.draft.chatId)
      : isInLinkedChat === undefined
        ? null
        : link.chat;
  const readers = useReaders(view, chat, person, directory.people);
  const hasLostLink = linked !== null && link === null;
  const kept = hasLostLink ? withoutLink(work.draft) : work.draft;
  const draft: NewHandoffDraft = {
    ...kept,
    personId: person?.id ?? null,
    facts: listFactsFor(kept.facts, chat),
  };
  const isReadOnly = work.isBusy || work.isUnknown;
  const [isMoreOpen, setIsMoreOpen] = React.useState(() =>
    hasMoreThanNeeded(draft),
  );
  const needsLook = draft.facts.some(({ check }) => check !== null);

  return (
    <NewWorkPane
      kind={KIND}
      icon={ICON}
      question="Who continues this work?"
      sendLabel="Pass it on"
      work={work}
      findProblems={() =>
        findHandoffProblems(draft, chat, choices.withoutPerson)
      }
      onSend={() => {
        if (chat !== null)
          work.send(buildHandoffMessage(draft, chat), draft.title.trim());
      }}
      onClose={onClose}
    >
      {(problemOf, problemField) => (
        <>
          <div className="grid gap-1.5">
            <WorkNameField
              title={draft.title}
              linked={linked}
              tasks={tasks}
              problem={problemOf("title")}
              isReadOnly={isReadOnly}
              onChange={change}
            />
            {linked === null ? null : (
              <p className="text-xs text-ink-secondary">
                {describeLink(linked, !hasLostLink, person?.name ?? "")}
              </p>
            )}
          </div>
          <PersonField
            label="Who continues"
            people={directory.people}
            person={person}
            problem={problemOf("person")}
            failure={directory.error}
            isReadOnly={isReadOnly}
            onRetry={() => void directory.refresh()}
            onChange={(personId) => change({ personId })}
          />
          <div>
            <ChatField
              chats={
                link === null
                  ? choices.chats
                  : chat === null
                    ? undefined
                    : [chat]
              }
              chat={chat}
              hasPerson={person !== null}
              hasFailed={
                link === null ? choices.hasFailed : inLinkedChat.hasFailed
              }
              isReadOnly={isReadOnly || link !== null}
              onRetry={link === null ? choices.refresh : inLinkedChat.refresh}
              onChange={(chatId) => change({ chatId })}
            />
          </div>
          <FormText
            name="summary"
            label="What is done, and what is still open"
            rows={6}
            value={draft.summary}
            problem={problemOf("summary")}
            isReadOnly={isReadOnly}
            onChange={(summary) => change({ summary })}
          />
          <Collapsible
            open={
              isMoreOpen ||
              needsLook ||
              hasLostLink ||
              (problemField !== null && isInMore(problemField))
            }
            onOpenChange={setIsMoreOpen}
          >
            <CollapsibleTrigger className="min-h-10 w-auto justify-start gap-1.5 text-ink-secondary">
              <ChevronDown aria-hidden="true" className="h-4 w-4" />
              Add more
            </CollapsibleTrigger>
            <CollapsiblePanel>
              <div className="grid gap-4 pt-2">
                <FormText
                  name="objective"
                  label="Goal"
                  rows={2}
                  value={readGoal(draft)}
                  problem={problemOf("objective")}
                  isReadOnly={isReadOnly}
                  onChange={(objective) => change({ objective })}
                />
                <FormText
                  name="expectedResult"
                  label="What comes back to you"
                  rows={2}
                  value={readExpectedResult(draft)}
                  problem={problemOf("expectedResult")}
                  isReadOnly={isReadOnly}
                  onChange={(expectedResult) => change({ expectedResult })}
                />
                <GoesWithIt
                  workspaceSlug={workspaceSlug}
                  chatId={chat === null || chat.kind === "new" ? null : chat.id}
                  chatsWithoutPerson={choices.withoutPerson}
                  facts={draft.facts}
                  files={draft.files}
                  isReadOnly={isReadOnly}
                  onChange={change}
                />
                <FormText
                  name="decisions"
                  label="What is decided, one line for each"
                  rows={2}
                  value={draft.decisions}
                  problem={problemOf("decisions")}
                  isReadOnly={isReadOnly}
                  onChange={(decisions) => change({ decisions })}
                />
                <FormText
                  name="constraints"
                  label="What must stay as it is, one line for each"
                  rows={2}
                  value={draft.constraints}
                  problem={problemOf("constraints")}
                  isReadOnly={isReadOnly}
                  onChange={(constraints) => change({ constraints })}
                />
              </div>
            </CollapsiblePanel>
          </Collapsible>
          <ReadersLine chat={chat} readers={readers} viewerId={viewerId} />
        </>
      )}
    </NewWorkPane>
  );
}

function HandoffFromItem({
  from,
  ...props
}: Omit<NewHandoffProps, "filters"> & {
  readonly from: OpenTask;
}): React.JSX.Element {
  const { view, onClose } = props;
  const workspaceSlug = view.workspace.slug;
  const scope = useOptionalWorkspaceId() ?? workspaceSlug;
  const { data, isError, refetch } = useQuery({
    queryKey: ["work-to-pass-on", scope, from.kind, from.itemId],
    retry: false,
    gcTime: 0,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    queryFn: ({ signal }) => readWorkItem(workspaceSlug, from, signal),
  });
  const empty = React.useMemo(() => {
    if (data === undefined) return undefined;
    const { chat } = toLinkedWork(data.opened.item, view);
    return data.detail.kind === "request"
      ? startFromRequest(data.detail.request, chat)
      : startFromHandoff(data.detail.handoff, chat);
  }, [data, view]);
  if (empty !== undefined)
    return <HandoffForm {...props} empty={empty} draftId={from.itemId} />;
  return (
    <PaneFrame
      kind={KIND}
      mark={ICON}
      title={isError ? "Not here" : "Loading"}
      headingRef={null}
      chatHref={null}
      onClose={onClose}
    >
      {isError ? (
        <div className="mt-4">
          <DetailFailure
            reason="Unable to read this work now."
            onRetry={() => void refetch()}
          />
        </div>
      ) : null}
    </PaneFrame>
  );
}

export function NewHandoff({
  from,
  filters,
  ...props
}: NewHandoffProps & {
  readonly from: OpenTask | null;
}): React.JSX.Element {
  const viewerId = props.view.viewer.participantId;
  const { chat: chatId, holder } = filters;
  const empty = React.useMemo(
    () => ({
      ...EMPTY_HANDOFF,
      chatId,
      personId: holder === viewerId ? null : holder,
    }),
    [chatId, holder, viewerId],
  );
  return from === null ? (
    <HandoffForm {...props} empty={empty} draftId="new" />
  ) : (
    <HandoffFromItem {...props} from={from} />
  );
}
