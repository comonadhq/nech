"use client";

import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@nech/ui";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, Redo2 } from "lucide-react";
import * as React from "react";
import type { NotDecided } from "../../lib/decision-news";
import {
  buildHandoffMessage,
  EMPTY_HANDOFF,
  findHandoffProblem,
  listFactsFor,
  startFromHandoff,
  startFromRequest,
  type NewHandoffDraft,
} from "../../lib/new-handoff";
import { pickChat } from "../../lib/new-work";
import type { WorkAddress, WorkFilters } from "../../lib/work-address";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import type { DecisionStore } from "../home/decision-store";
import { submitHandoffCreate } from "../handoffs/handoffs-api";
import { DetailFailure } from "../list-page/detail-states";
import { PaneFrame } from "../list-page/pane-frame";
import { useOptionalWorkspaceId } from "../providers";
import { Choice } from "../workspace-chrome";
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
  usePersonChoices,
  useReaders,
} from "./use-new-work-choices";
import { toLinkedWork, useOwnTasks } from "./use-own-tasks";
import { repairFacts } from "./use-things-to-add";
import { readWorkItem } from "./use-work-item";

const KIND = "Pass work on";
const ICON = <Redo2 aria-hidden="true" className="h-4 w-4" />;
const NOT_LINKED = "not-linked";

interface NewHandoffProps {
  readonly view: WorkspaceShellView;
  readonly filters: Pick<WorkFilters, "chat" | "holder">;
  readonly store: DecisionStore;
  readonly onClose: () => void;
  readonly onSent: (itemId: string, title: string) => void;
  readonly onNotSent: (news: NotDecided) => void;
  readonly onDiscarded: (bringBack: () => void) => void;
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
    repair: (raw, broken) => repairFacts(workspaceSlug, raw, broken),
    onSent,
    onNotSent,
    onDiscarded,
  });
  const { change } = work;
  const linked = work.draft.work;
  const tasks = useOwnTasks(view);
  const options = [
    ...(linked === null || tasks.some(({ id }) => id === linked.id)
      ? []
      : [linked]),
    ...tasks,
  ];
  const directory = usePersonChoices(view);
  const person =
    directory.people?.find(({ id }) => id === work.draft.personId) ?? null;
  const choices = useChatChoices(view, person, false);
  const chat =
    linked === null
      ? pickChat(choices.chats ?? [], work.draft.chatId)
      : linked.chat;
  const readers = useReaders(view, chat, person, directory.people);
  const people =
    linked === null
      ? directory.people
      : readers === undefined
        ? undefined
        : directory.people?.filter(({ id }) =>
            readers.some(({ participantId }) => participantId === id),
          );
  const draft: NewHandoffDraft = {
    ...work.draft,
    personId: people?.some(({ id }) => id === person?.id)
      ? (person?.id ?? null)
      : null,
    facts: listFactsFor(work.draft.facts, chat),
  };
  const isReadOnly = work.isBusy || work.isUnknown;
  const [areLimitsOpen, setAreLimitsOpen] = React.useState(
    draft.decisions !== "" || draft.constraints !== "",
  );

  function linkTo(workId: string) {
    const next = options.find(({ id }) => id === workId) ?? null;
    const hasOwnTitle =
      draft.title.trim() !== "" && draft.title !== (linked?.title ?? "");
    change({
      work: next,
      ...(hasOwnTitle ? {} : { title: next?.title ?? "" }),
      ...(next === null ? {} : { chatId: next.chat.id }),
    });
  }

  return (
    <NewWorkPane
      kind={KIND}
      icon={ICON}
      question="Who continues this work?"
      sendLabel="Pass it on"
      work={work}
      findProblem={() => findHandoffProblem(draft, chat)}
      onSend={() => {
        if (chat !== null)
          work.send(buildHandoffMessage(draft, chat), draft.title.trim());
      }}
      onClose={onClose}
    >
      {(problemOf) => {
        const limitProblem = problemOf("decisions") ?? problemOf("constraints");
        return (
          <>
            {options.length === 0 ? null : (
              <div>
                <Choice
                  label="Work"
                  value={linked?.id ?? NOT_LINKED}
                  options={[
                    { id: NOT_LINKED, label: "Something new" },
                    ...options.map(({ id, title }) => ({ id, label: title })),
                  ]}
                  disabled={isReadOnly}
                  onChange={linkTo}
                />
                {linked === null ? null : (
                  <p className="mt-1.5 text-xs text-ink-secondary">
                    The request stays with you. The result comes back to you,
                    and then you answer the request.
                  </p>
                )}
              </div>
            )}
            <FormText
              name="title"
              label="Name of the work"
              value={draft.title}
              problem={problemOf("title")}
              isReadOnly={isReadOnly}
              onChange={(title) => change({ title })}
            />
            <PersonField
              label="Who continues"
              people={people}
              person={draft.personId === null ? null : person}
              problem={problemOf("person")}
              failure={directory.error}
              isReadOnly={isReadOnly}
              onRetry={() => void directory.refresh()}
              onChange={(personId) => change({ personId })}
            />
            <div>
              <ChatField
                chats={linked === null ? choices.chats : [linked.chat]}
                chat={chat}
                hasPerson={person !== null}
                hasFailed={linked === null && choices.hasFailed}
                isReadOnly={isReadOnly || linked !== null}
                onRetry={choices.refresh}
                onChange={(chatId) => change({ chatId })}
              />
            </div>
            <FormText
              name="summary"
              label="Done, and still open"
              rows={4}
              value={draft.summary}
              problem={problemOf("summary")}
              isReadOnly={isReadOnly}
              onChange={(summary) => change({ summary })}
            />
            <FormText
              name="objective"
              label="Goal"
              rows={2}
              value={draft.objective}
              problem={problemOf("objective")}
              isReadOnly={isReadOnly}
              onChange={(objective) => change({ objective })}
            />
            <FormText
              name="expectedResult"
              label="What comes back to you"
              rows={2}
              value={draft.expectedResult}
              problem={problemOf("expectedResult")}
              isReadOnly={isReadOnly}
              onChange={(expectedResult) => change({ expectedResult })}
            />
            <GoesWithIt
              workspaceSlug={workspaceSlug}
              chatId={chat === null || chat.kind === "new" ? null : chat.id}
              facts={draft.facts}
              files={draft.files}
              isReadOnly={isReadOnly}
              onChange={change}
            />
            <Collapsible
              open={areLimitsOpen || limitProblem !== null}
              onOpenChange={setAreLimitsOpen}
            >
              <CollapsibleTrigger className="min-h-10 w-auto justify-start gap-1.5 text-ink-secondary">
                <ChevronDown aria-hidden="true" className="h-4 w-4" />
                Decisions and limits
              </CollapsibleTrigger>
              <CollapsiblePanel>
                <div className="grid gap-4 pt-2">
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
        );
      }}
    </NewWorkPane>
  );
}

function HandoffFromItem({
  from,
  ...props
}: Omit<NewHandoffProps, "filters"> & {
  readonly from: NonNullable<WorkAddress["open"]>;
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
  readonly from: WorkAddress["open"];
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
