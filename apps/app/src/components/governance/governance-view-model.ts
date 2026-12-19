import type { PolicyDraftState } from "../../lib/governance-model";

export const GOVERNANCE_SCOPES = [
  "workspace",
  "channel",
  "participant",
  "request",
] as const;

export type GovernanceScope = (typeof GOVERNANCE_SCOPES)[number];

export interface GovernanceEditGuardInput {
  readonly state: PolicyDraftState;
  readonly busy: boolean;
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
  const { state, busy } = input;
  return {
    navigationDisabled: state.kind !== "viewing",
    fieldsetDisabled: busy || state.kind === "conflict",
    canSave: state.kind === "editing" && !busy,
    canReload: state.kind === "conflict" && !busy,
    canDiscard: state.kind !== "viewing" && !busy,
  };
}
