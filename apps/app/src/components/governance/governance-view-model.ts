import type { PolicyTargetDto } from "@nech/contracts";
import {
  policyTargetKey,
  type PolicyDraftState,
} from "../../lib/governance-model";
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

export function nameTarget(
  target: PolicyTargetDto,
  names: Pick<WorkspaceShellView, "channels" | "participants">,
): string {
  const id = policyTargetKey(target);
  return target.scope === "workspace"
    ? "the workspace"
    : (names.channels.find((one) => one.conversationId === id)?.name ??
        names.participants.find((one) => one.participantId === id)
          ?.displayName ??
        `this ${target.scope}`);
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
    canReload: state.kind === "conflict" && !busy,
    canDiscard: state.kind !== "viewing" && !busy,
  };
}
