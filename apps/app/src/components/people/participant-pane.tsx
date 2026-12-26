"use client";

import type { ParticipantProfileDto } from "@nech/contracts";
import { StateMark } from "@nech/ui";
import * as React from "react";
import { namePartyFor } from "../../lib/sender-person";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { DetailFailure, RefreshFailure } from "../list-page/detail-states";
import { PaneFrame } from "../list-page/pane-frame";
import { AiPaneContent, nameWorksThrough } from "./ai-pane-content";
import { AskField } from "./ask-field";
import type { ParticipantPaneProps } from "./pane-props";
import { PersonPaneContent } from "./person-pane-content";
import { FIRST_FIELD, ProfileForm, ProfileFormFoot } from "./profile-form";
import {
  findProfileRights,
  LastMessage,
  OpenInChat,
  ProfileMenu,
  ProfileSign,
  type PaneKind,
} from "./profile-head";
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
  { ownerParticipantId }: ParticipantProfileDto,
  view: WorkspaceShellView,
  ai: ParticipantPaneProps["ai"],
): string | null | undefined {
  if (ownerParticipantId === null) return null;
  return (
    ai?.personName ??
    view.participants.find(
      ({ participantId }) => participantId === ownerParticipantId,
    )?.displayName
  );
}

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

export function ParticipantPane(
  props: ParticipantPaneProps,
): React.JSX.Element {
  const { view, participantId, drafts, person, ai, nowMs, onNews } = props;
  const viewerId = view.viewer.participantId;
  const workspaceSlug = view.workspace.slug;
  const { profile, hasFailed, refresh } = useParticipantProfile(
    workspaceSlug,
    participantId,
  );
  const form = useProfileForm(props);
  const formId = React.useId();
  const [isConfirming, setIsConfirming] = React.useState(false);
  const { draft } = form;
  const contentRef = useFocusOfForm(
    draft !== null && profile !== undefined,
    draft !== null && draft.edited === draft.observed,
  );
  const frame = {
    headingRef: props.headingRef,
    chatHref: null,
    onClose: props.onClose,
  };

  if (profile === undefined) {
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

  const { displayName, active } = profile;
  const rights = findProfileRights(profile, view.viewer);
  const isAi = rights.kind === "own_ai" || rights.kind === "other_ai";
  const ownerDisplayName = isAi ? findOwnerName(profile, view, ai) : null;
  const through = isAi ? nameWorksThrough(profile, ai) : null;
  const { mayWrite } = rights;
  const canAnswer = props.trouble === null || props.trouble.kind === "not_sent";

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
            onEdit={(kind) => form.start(kind, profile)}
          />
        </>
      }
      facts={
        <>
          <span className="[overflow-wrap:anywhere]">@{profile.handle}</span>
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
        ) : mayWrite && canAnswer ? (
          <AskField
            view={view}
            profile={profile}
            personOfOther={
              profile.ownerParticipantId === viewerId
                ? null
                : (ownerDisplayName ?? null)
            }
            drafts={drafts}
            onNews={onNews}
          />
        ) : null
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
        ) : rights.kind === "guest" ? null : (
          <PersonPaneContent
            view={view}
            profile={profile}
            person={person}
            nowMs={nowMs}
            hrefOf={props.hrefOf}
            onOpen={props.onOpen}
            onEdit={() => form.start("details", profile)}
          />
        )}
      </div>
    </PaneFrame>
  );
}
