"use client";

import {
  resolveAgentHarness,
  type ConnectionSummaryDto,
  type ParticipantProfileDto,
} from "@nech/contracts";
import * as React from "react";
import { hasOnlyEndedAccess } from "../../lib/connection-access-model";
import type { DirectoryRow } from "../../lib/people-directory-model";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { AnswerPermissions } from "../agents/answer-permissions";
import { AiByItselfPanel } from "../ai-setup/ai-by-itself-panel";
import { AiTopicsPanel } from "../ai-topics/ai-topics-panel";
import { useShownItem } from "../home/decision-store";
import { OwnAiChats, SharedChats } from "./ai-pane-chats";
import { Trouble } from "./ai-pane-trouble";
import { isFocusLost } from "./guest-focus";
import { ClosableFailure } from "./guest-parts";
import { nameAccessItem, nameAction } from "./guest-words";
import type { ParticipantPaneProps } from "./pane-props";
import type { ProfileRights } from "./profile-head";
import { Topics } from "./profile-parts";
import { OpenTasks } from "./profile-tasks";
import { StopAccess } from "./stop-access";
import { useAccessFailures } from "./use-guests";

const NO_CONNECTIONS: readonly ConnectionSummaryDto[] = [];

type AiContentProps = Pick<
  ParticipantPaneProps,
  "view" | "trouble" | "tasks" | "connections" | "nowMs" | "onChanged"
> & {
  readonly profile: ParticipantProfileDto;
  readonly rights: ProfileRights;
  readonly onStopped: () => void;
  readonly onFocusLost: () => void;
};

function useStopFailure(
  { workspace }: Pick<WorkspaceShellView, "workspace">,
  { participantId, displayName }: ParticipantProfileDto,
) {
  const item = nameAccessItem(workspace, participantId);
  const { find, keep, forget } = useAccessFailures(workspace.id);
  const tellNotStopped = useShownItem(item);
  return {
    reason: find(item.itemId)?.refusal ?? null,
    close: () => forget(item.itemId),
    tell: (refusal: string) => {
      const news = { itemName: nameAction("revoke", displayName), refusal };
      keep({ ...item, ...news });
      tellNotStopped(news);
    },
  };
}

type StopFailure = ReturnType<typeof useStopFailure>;

export function nameWorksThrough(
  { displayName, primaryProvider }: ParticipantProfileDto,
  ai: Pick<DirectoryRow, "worksThrough"> | null,
): string | null {
  const own = resolveAgentHarness(primaryProvider)?.displayName;
  const names = (ai?.worksThrough ?? (own === undefined ? [] : [own])).filter(
    (name) => resolveAgentHarness(name)?.category !== "custom",
  );
  return names.every((name) => name === displayName)
    ? null
    : `through ${new Intl.ListFormat("en-GB").format(names)}`;
}

function Permissions({
  view,
  profile,
}: Pick<AiContentProps, "view" | "profile">): React.JSX.Element {
  return (
    <div className="mt-6 empty:hidden">
      <AnswerPermissions
        workspace={view.workspace}
        agentParticipantId={profile.participantId}
        agentName={profile.displayName}
      />
    </div>
  );
}

function OwnAi({
  view,
  profile,
  tasks,
  connections = NO_CONNECTIONS,
  nowMs,
  stopFailure,
  onStopped,
  onFocusLost,
  onChanged,
}: AiContentProps & {
  readonly stopFailure: StopFailure;
}): React.JSX.Element {
  const { participantId, displayName } = profile;
  const workspaceSlug = view.workspace.slug;
  return (
    <>
      <Topics
        title="Others can ask it about"
        workspaceSlug={workspaceSlug}
        profile={profile}
        empty={null}
      >
        <AiTopicsPanel workspaceSlug={workspaceSlug} profile={profile} />
      </Topics>
      <div className="mt-4 empty:hidden">
        <AiByItselfPanel provider={profile.primaryProvider} />
      </div>
      <OpenTasks
        title="Open tasks"
        view={view}
        participantId={participantId}
        known={tasks}
        nowMs={nowMs}
      />
      <OwnAiChats
        view={view}
        profile={profile}
        connections={connections}
        isStopped={hasOnlyEndedAccess(connections)}
        nowMs={nowMs}
      />
      <Permissions view={view} profile={profile} />
      <StopAccess
        name={displayName}
        participantId={participantId}
        workspaceSlug={workspaceSlug}
        connections={connections}
        failure={stopFailure.reason}
        onFailed={stopFailure.tell}
        onFailureClosed={stopFailure.close}
        onStopped={onStopped}
        onFocusLost={onFocusLost}
        onChanged={onChanged}
      />
    </>
  );
}

function OtherAi({
  view,
  profile,
  rights,
  tasks,
  nowMs,
}: AiContentProps): React.JSX.Element {
  const { participantId, active } = profile;
  return (
    <>
      <Topics
        title={active ? "Ask it about" : "Others could ask it about"}
        workspaceSlug={view.workspace.slug}
        profile={profile}
        empty={active ? "Nobody wrote this yet." : null}
      />
      <OpenTasks
        title="Open tasks that you can see"
        view={view}
        participantId={participantId}
        known={tasks}
        nowMs={nowMs}
      />
      {active ? (
        <SharedChats view={view} participantId={participantId} />
      ) : null}
      {rights.actsForIt ? <Permissions view={view} profile={profile} /> : null}
    </>
  );
}

export function AiPaneContent(props: AiContentProps): React.JSX.Element {
  const {
    view,
    profile,
    rights,
    trouble,
    connections = NO_CONNECTIONS,
    onFocusLost,
  } = props;
  const isOwn = rights.kind === "own_ai" && rights.actsForIt;
  const stopFailure = useStopFailure(view, profile);
  const wasOwn = React.useRef(isOwn);
  React.useEffect(() => {
    const hasNewPerson = wasOwn.current && !isOwn;
    wasOwn.current = isOwn;
    if (hasNewPerson && stopFailure.reason !== null && isFocusLost())
      onFocusLost();
  });
  return (
    <>
      {stopFailure.reason === null ? null : (
        <ClosableFailure
          text={stopFailure.reason}
          onClose={() => {
            stopFailure.close();
            onFocusLost();
          }}
        />
      )}
      {rights.actsForIt ? (
        <Trouble
          trouble={trouble}
          connections={connections}
          workspaceSlug={view.workspace.slug}
          participantId={profile.participantId}
        />
      ) : null}
      {isOwn ? (
        <OwnAi {...props} stopFailure={stopFailure} />
      ) : (
        <OtherAi {...props} />
      )}
    </>
  );
}
