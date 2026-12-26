"use client";

import type { ParticipantProfileDto } from "@nech/contracts";
import { StateMark } from "@nech/ui";
import * as React from "react";
import { namePartyFor } from "../../lib/sender-person";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { DetailFailure, RefreshFailure } from "../list-page/detail-states";
import { PaneFrame } from "../list-page/pane-frame";
import { AiPaneContent, nameWorksThrough } from "./ai-pane-content";
import { describeTrouble } from "./ai-pane-trouble";
import { AskField } from "./ask-field";
import type { ParticipantPaneProps } from "./pane-props";
import { PersonPaneContent } from "./person-pane-content";
import { FIRST_FIELD, ProfileForm, ProfileFormFoot } from "./profile-form";
import {
  findNewestOwner,
  findPersonName,
  findProfileRights,
  LastMessage,
  nameRole,
  OpenInChat,
  ProfileMenu,
  ProfileSign,
  type PaneKind,
} from "./profile-head";
import { PartFailed } from "./profile-parts";
import { useProfileForm } from "./profile-save";
import { useParticipantProfile } from "./use-profile";

const KIND_WORDS = {
  own_ai: "Your AI",
  other_ai: "AI",
  you: "You",
  person: "Person",
  guest: "Guest",
} as const satisfies Readonly<Record<PaneKind, string>>;

function findOwnerName(
  profile: ParticipantProfileDto,
  view: WorkspaceShellView,
  ai: ParticipantPaneProps["ai"],
): string | null | undefined {
  const { ownerParticipantId } = profile;
  if (ownerParticipantId === null) return null;
  const inRow =
    ai?.ownerParticipantId === ownerParticipantId ? ai.personName : null;
  return inRow ?? findPersonName(view, profile);
}

function GuestNotShown({
  onRetry,
}: {
  readonly onRetry: (() => void) | null;
}): React.JSX.Element {
  return (
    <div className="mt-4">
      {onRetry === null ? (
        <p className="text-ink-secondary">
          The person who manages its channel sees more.
        </p>
      ) : (
        <PartFailed text="Nech could not read this guest." onRetry={onRetry} />
      )}
    </div>
  );
}

const hasNoAccess = (
  { kind }: ParticipantProfileDto,
  ai: ParticipantPaneProps["ai"],
): boolean => kind === "agent" && ai?.worksThrough.length === 0;

function useFocusOfForm(
  isOpen: boolean,
  isFresh: boolean,
): React.RefObject<HTMLDivElement | null> {
  const contentRef = React.useRef<HTMLDivElement>(null);
  const wasOpen = React.useRef(isOpen);
  React.useEffect(() => {
    if (wasOpen.current === isOpen) return;
    wasOpen.current = isOpen;
    if (isOpen && !isFresh) return;
    const frame = requestAnimationFrame(() => {
      const content = contentRef.current;
      const target = isOpen
        ? content?.querySelector<HTMLElement>(FIRST_FIELD)
        : content;
      target?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [isOpen, isFresh]);
  return contentRef;
}

export function ParticipantPane({
  onRetryGuests = null,
  ...props
}: ParticipantPaneProps & {
  readonly onRetryGuests?: (() => void) | null;
}): React.JSX.Element {
  const { view, participantId, drafts, person, ai, nowMs, onNews } = props;
  const viewerId = view.viewer.participantId;
  const workspaceSlug = view.workspace.slug;
  const {
    profile: read,
    hasFailed,
    refresh,
  } = useParticipantProfile(workspaceSlug, participantId);
  const form = useProfileForm(props);
  const formId = React.useId();
  const [isConfirming, setIsConfirming] = React.useState(false);
  const { draft } = form;
  const contentRef = useFocusOfForm(
    draft !== null && read !== undefined,
    draft !== null && draft.edited === draft.observed,
  );
  const frame = {
    headingRef: props.headingRef,
    chatHref: null,
    onClose: props.onClose,
  };

  if (read === undefined) {
    const isPerson = person !== null || participantId === viewerId;
    return (
      <PaneFrame
        {...frame}
        kind={isPerson ? "Person" : ai === null ? "Person or AI" : "AI"}
        mark="clear"
        title={
          person?.name ??
          ai?.name ??
          (hasFailed ? "Nech cannot show this" : "Loading")
        }
      >
        <div className="mt-4">
          {hasFailed ? (
            <DetailFailure
              reason="Nech could not read this profile. It can be gone, or the connection has a problem."
              onRetry={refresh}
            />
          ) : (
            <p className="text-ink-secondary">Loading the profile</p>
          )}
        </div>
      </PaneFrame>
    );
  }

  const profile = {
    ...read,
    ownerParticipantId: findNewestOwner(read, ai, viewerId),
  };
  const { displayName, active } = profile;
  const rights = findProfileRights(profile, view.viewer);
  const isAi = rights.kind === "own_ai" || rights.kind === "other_ai";
  const ownerDisplayName = isAi ? findOwnerName(profile, view, ai) : null;
  const through = isAi ? nameWorksThrough(profile, ai) : null;
  const role = nameRole(profile);
  const { mayWrite } = rights;
  const canAnswer =
    (props.trouble === null || props.trouble.kind === "not_sent") &&
    !hasNoAccess(profile, ai);
  const isToldAbove =
    rights.actsForIt &&
    describeTrouble(props.trouble, props.connections ?? []) !== null;

  return (
    <PaneFrame
      {...frame}
      kind={profile.kind === "service" ? "Service" : KIND_WORDS[rights.kind]}
      mark={
        active ? (
          <ProfileSign profile={profile} />
        ) : (
          <StateMark state="closed" />
        )
      }
      title={namePartyFor(viewerId, { ...profile, ownerDisplayName })}
      more={
        <>
          {mayWrite ? (
            <OpenInChat
              workspaceSlug={workspaceSlug}
              participantId={participantId}
              onNews={onNews}
            />
          ) : null}
          <ProfileMenu
            workspaceSlug={workspaceSlug}
            participantId={participantId}
            rights={rights}
            isFormOpen={draft !== null}
            onEdit={(kind) => form.start(kind, read)}
          />
        </>
      }
      facts={
        <>
          <span className="[overflow-wrap:anywhere]">@{profile.handle}</span>
          {role === null ? null : <span>{role}</span>}
          {through === null ? null : <span>{through}</span>}
          <LastMessage at={ai?.lastMessageAt ?? null} nowMs={nowMs} />
        </>
      }
      foot={
        draft !== null ? (
          <ProfileFormFoot
            formId={formId}
            form={form}
            draft={draft}
            isConfirming={isConfirming}
            onStopConfirming={() => setIsConfirming(false)}
          />
        ) : !mayWrite ? null : canAnswer ? (
          <AskField
            view={view}
            profile={profile}
            kind={rights.kind}
            drafts={drafts}
            onNews={onNews}
          />
        ) : isToldAbove ? null : (
          <p className="text-ink-secondary">
            It has no access now, so it cannot read a question.
          </p>
        )
      }
    >
      <div
        ref={contentRef}
        tabIndex={-1}
        data-testid="participant-pane"
        className="outline-none"
      >
        {hasFailed ? (
          <div className="mt-4">
            <RefreshFailure onRetry={refresh} />
          </div>
        ) : null}
        {active ? null : (
          <p className="mt-4 font-medium">Not in this Workspace any more.</p>
        )}
        {draft !== null ? (
          <ProfileForm
            formId={formId}
            view={view}
            draft={draft}
            isSelf={form.isSelf}
            problem={form.problem}
            change={form.change}
            type={form.type}
            endTyping={form.endTyping}
            takeSaved={form.takeSaved}
            onSubmit={() => {
              if (!form.isReady()) return;
              if (form.ownerChange === null) void form.save();
              else setIsConfirming(true);
            }}
          />
        ) : isAi ? (
          <AiPaneContent
            view={view}
            profile={profile}
            rights={rights}
            trouble={props.trouble}
            tasks={props.tasks}
            connections={props.connections}
            nowMs={nowMs}
            onStopped={() =>
              onNews({ text: `${displayName} has no access any more.` })
            }
            onFocusLost={() => contentRef.current?.focus()}
            onChanged={props.onChanged}
          />
        ) : rights.kind === "guest" ? (
          <GuestNotShown onRetry={onRetryGuests} />
        ) : (
          <PersonPaneContent
            view={view}
            profile={profile}
            person={person}
            nowMs={nowMs}
            hrefOf={props.hrefOf}
            onOpen={props.onOpen}
            onEdit={() => form.start("details", read)}
          />
        )}
      </div>
    </PaneFrame>
  );
}
