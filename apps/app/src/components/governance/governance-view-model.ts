import type { PolicyTargetDto } from "@nech/contracts";
import type { PolicyDraftState } from "../../lib/governance-model";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";

export const GOVERNANCE_SCOPES = [
  "workspace",
  "channel",
  "participant",
  "request",
] as const;

export type GovernanceScope = (typeof GOVERNANCE_SCOPES)[number];

export const CHOOSE_FIRST: Readonly<Record<GovernanceScope, string>> = {
  workspace: "",
  channel: "Choose a channel first.",
  participant: "Choose a person or an AI first.",
  request: "Choose a request first.",
};

export const participantLabel = (
  p: WorkspaceShellView["participants"][number],
) => `${p.displayName} (@${p.handle})`;

export function nameTarget(
  target: PolicyTargetDto,
  workspaceName: string,
  names: Pick<WorkspaceShellView, "channels" | "participants">,
): string {
  if (target.scope === "workspace") return workspaceName;
  if (target.scope === "request") return "this request";
  if (target.scope === "channel") {
    const channel = names.channels.find(
      (c) => c.conversationId === target.conversationId,
    );
    return channel ? "#" + channel.slug : "this channel";
  }
  const person = names.participants.find(
    (p) => p.participantId === target.participantId,
  );
  return person ? participantLabel(person) : "this participant";
}

export interface GovernanceEditGuardInput {
  readonly state: PolicyDraftState;
  readonly busy: boolean;
  readonly canEdit: boolean;
}

export interface GovernanceEditGuardState {
  readonly navigationDisabled: boolean;
  readonly fieldsetDisabled: boolean;
  readonly canSave: boolean;
  readonly canReload: boolean;
  readonly canDiscard: boolean;
}

export function isGovernanceScope(
  value: string | null | undefined,
): value is GovernanceScope {
  return (
    value === "workspace" ||
    value === "channel" ||
    value === "participant" ||
    value === "request"
  );
}

export function evaluateGovernanceEditGuard(
  input: GovernanceEditGuardInput,
): GovernanceEditGuardState {
  const { state, busy, canEdit } = input;
  return {
    navigationDisabled: state.kind !== "viewing",
    fieldsetDisabled: busy || !canEdit || state.kind === "conflict",
    canSave: state.kind === "editing" && !busy && canEdit,
    canReload: state.kind === "conflict" && !busy && canEdit,
    canDiscard: state.kind !== "viewing" && !busy,
  };
}
