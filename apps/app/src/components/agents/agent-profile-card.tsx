"use client";

import {
  resolveAgentHarness,
  topicLabel,
  type ParticipantProfileDto,
} from "@nech/contracts";
import { Alert, Badge, Button, HarnessIcon } from "@nech/ui";
import * as React from "react";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { AiByItselfPanel } from "../ai-setup/ai-by-itself-panel";
import { AiTopicsPanel } from "../ai-topics/ai-topics-panel";
import { AnswerPermissions } from "./answer-permissions";
import { RenameAgent } from "./rename-agent";
import { AskQuestion } from "../knowledge/ask-question-dialog";
import { Choice, MultiChoice, TextField } from "../workspace-chrome";
import {
  canAdminEditProfile,
  canMessageOrAskProfile,
  formatAgentOwnerLabel,
  previewOwnerChange,
} from "./agents-model";
import { OwnerChangeDialog } from "./owner-change-dialog";

export function AgentProfileCard({
  view,
  profile,
  original,
  editing,
  self,
  asking,
  profileError,
  writeError,
  writeNotice,
  writeBusy,
  onStartEdit,
  onChangeEditing,
  onSave,
  onCancelEdit,
  onMessage,
  onOpenAsk,
  onCloseAsk,
  onAskCreated,
  onReloadProfile,
}: {
  readonly view: WorkspaceShellView;
  readonly profile: ParticipantProfileDto | undefined;
  readonly original: ParticipantProfileDto | null;
  readonly editing: ParticipantProfileDto | null;
  readonly self: boolean;
  readonly asking: boolean;
  readonly profileError: string;
  readonly writeError: string;
  readonly writeNotice: string;
  readonly writeBusy: boolean;
  readonly onStartEdit: (profile: ParticipantProfileDto) => void;
  readonly onChangeEditing: (next: ParticipantProfileDto) => void;
  readonly onSave: () => Promise<void>;
  readonly onCancelEdit: (participantId: string) => void;
  readonly onMessage: (participantId: string) => Promise<void>;
  readonly onOpenAsk: () => void;
  readonly onCloseAsk: () => void;
  readonly onAskCreated: (knowledgeRequestId: string) => void;
  readonly onReloadProfile: () => Promise<void>;
}): React.JSX.Element {
  const admin = canAdminEditProfile(
    view.viewer.canManageWorkspace,
    profile?.kind,
  );
  const isOwnAi =
    profile !== undefined &&
    profile.active &&
    profile.kind === "agent" &&
    profile.ownerParticipantId === view.viewer.participantId;
  const humanOwners = view.participants.filter(
    (participant) => participant.kind === "human",
  );
  const [confirming, setConfirming] =
    React.useState<ParticipantProfileDto | null>(null);
  const ownerChange =
    original !== null && editing !== null
      ? previewOwnerChange({
          viewer: view.viewer,
          profile: original,
          nextOwnerId: editing.ownerParticipantId,
          people: view.participants,
        })
      : null;

  return (
    <section className="space-y-4 rounded-xl border border-edge bg-surface p-5">
      {profile ? (
        <>
          <h2 className="flex flex-wrap items-center gap-2 text-xl font-semibold">
            {profile.kind === "agent" || profile.kind === "service" ? (
              <HarnessIcon
                harness={profile.primaryProvider}
                className="h-5 w-5 text-accent"
              />
            ) : null}
            <span>
              {profile.displayName} · @{profile.handle}
            </span>
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            <Badge>
              {profile.kind} · {profile.role} ·{" "}
              {profile.active ? "Active" : "Inactive"}
            </Badge>
            {(profile.kind === "agent" || profile.kind === "service") &&
            profile.primaryProvider ? (
              <Badge tone="accent" className="inline-flex items-center gap-1">
                <HarnessIcon
                  harness={profile.primaryProvider}
                  className="h-3 w-3"
                />
                <span>
                  {resolveAgentHarness(profile.primaryProvider)?.displayName ??
                    profile.primaryProvider}
                </span>
              </Badge>
            ) : null}
          </div>
          <p className="text-sm text-ink-muted">
            Revision {profile.profileRevision}
          </p>
          {!editing && profile.active && (admin || isOwnAi) ? (
            <RenameAgent
              key={profile.participantId}
              workspaceSlug={view.workspace.slug}
              profile={profile}
            />
          ) : null}
          {editing ? (
            <>
              <TextField
                label="Handle"
                value={editing.handle}
                disabled={editing.kind !== "human"}
                onChange={(handle) => onChangeEditing({ ...editing, handle })}
              />
              <TextField
                label="Description"
                multiline
                value={editing.description ?? ""}
                onChange={(description) =>
                  onChangeEditing({
                    ...editing,
                    description: description || null,
                  })
                }
              />
              <MultiChoice
                label="Profile capabilities"
                limit={32}
                values={editing.capabilities}
                onChange={(capabilities) =>
                  onChangeEditing({ ...editing, capabilities })
                }
              />
              <MultiChoice
                label="Knowledge domains"
                limit={32}
                values={editing.knowledgeDomains}
                onChange={(knowledgeDomains) =>
                  onChangeEditing({ ...editing, knowledgeDomains })
                }
              />
              {!self &&
              (editing.kind === "agent" || editing.kind === "service") ? (
                <Choice
                  label="Agent owner"
                  value={editing.ownerParticipantId ?? "__unassigned__"}
                  options={[
                    { id: "__unassigned__", label: "Unassigned" },
                    ...humanOwners.map((human) => ({
                      id: human.participantId,
                      label: `${human.displayName} (@${human.handle})`,
                    })),
                  ]}
                  onChange={(nextOwner) =>
                    onChangeEditing({
                      ...editing,
                      ownerParticipantId:
                        nextOwner === "__unassigned__" ? null : nextOwner,
                    })
                  }
                />
              ) : null}
              <Button
                disabled={writeBusy}
                onClick={() => {
                  if (ownerChange === null) void onSave();
                  else setConfirming(editing);
                }}
              >
                Save profile
              </Button>{" "}
              <OwnerChangeDialog
                preview={confirming === editing ? ownerChange : null}
                busy={writeBusy}
                onCancel={() => setConfirming(null)}
                onConfirm={() => {
                  setConfirming(null);
                  void onSave();
                }}
              />
              <Button
                variant="secondary"
                onClick={() => onCancelEdit(profile.participantId)}
              >
                Cancel
              </Button>
            </>
          ) : (
            <>
              <p className="wrap-anywhere">{profile.description}</p>
              {profile.knowledgeDomains.length === 0 ? null : (
                <p className="wrap-anywhere">
                  Can help with ·{" "}
                  {profile.knowledgeDomains.map(topicLabel).join(", ")}
                </p>
              )}
              {profile.capabilities.length === 0 ? null : (
                <p>Capabilities · {profile.capabilities.join(", ")}</p>
              )}
              {isOwnAi ? (
                <React.Fragment key={profile.participantId}>
                  <AiTopicsPanel
                    workspaceSlug={view.workspace.slug}
                    profile={profile}
                  />
                  <AiByItselfPanel provider={profile.primaryProvider} />
                </React.Fragment>
              ) : null}
              {profile.kind === "agent" || profile.kind === "service" ? (
                <p>
                  Owner ·{" "}
                  {formatAgentOwnerLabel(
                    profile.ownerParticipantId,
                    view.participants,
                  )}
                </p>
              ) : null}
              {profile.kind === "agent" || profile.kind === "service" ? (
                <AnswerPermissions
                  key={`answers:${profile.participantId}`}
                  workspace={view.workspace}
                  agentParticipantId={profile.participantId}
                  agentName={profile.displayName}
                />
              ) : null}
              <div className="flex flex-wrap gap-2">
                {admin ? (
                  <Button
                    variant="secondary"
                    onClick={() => onStartEdit(profile)}
                  >
                    Edit participant
                  </Button>
                ) : null}
                {canMessageOrAskProfile(profile, view.viewer.participantId) ? (
                  <>
                    <Button
                      disabled={writeBusy}
                      onClick={() => void onMessage(profile.participantId)}
                    >
                      Message
                    </Button>
                    <Button variant="secondary" onClick={onOpenAsk}>
                      Ask question
                    </Button>
                  </>
                ) : null}
              </div>
              {asking ? (
                <AskQuestion
                  view={view}
                  recipient={profile}
                  onClose={onCloseAsk}
                  onCreated={onAskCreated}
                />
              ) : null}
            </>
          )}
        </>
      ) : (
        <div className="space-y-2">
          <p>{profileError || "Select a participant to see their profile."}</p>
          {profileError === "" ? null : (
            <Button variant="secondary" onClick={() => void onReloadProfile()}>
              Try again
            </Button>
          )}
        </div>
      )}
      {writeNotice ? (
        <Alert tone="warning" data-testid="owner-message-notice">
          {writeNotice}
        </Alert>
      ) : null}
      {writeError ? (
        <Alert tone="danger">
          {writeError}{" "}
          <Button onClick={() => void onReloadProfile()}>Reload profile</Button>
        </Alert>
      ) : null}
    </section>
  );
}
