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
  request: "Load a request first.",
};

export const participantLabel = (
  p: WorkspaceShellView["participants"][number],
) => `@${p.handle} · ${p.displayName}`;

export function nameTarget(
  target: PolicyTargetDto,
  names: Pick<WorkspaceShellView, "channels" | "participants">,
): string {
  if (target.scope === "workspace") return "the workspace";
  if (target.scope === "request") return "this request";
  if (target.scope === "channel")
    return (
      names.channels.find((c) => c.conversationId === target.conversationId)
        ?.name ?? "this channel"
    );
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
