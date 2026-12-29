import type { PolicyLayerRulesDto, PolicyTargetDto } from "@nech/contracts";
import {
  clockToMinutes,
  formOf,
  parseUtcClock,
  wordsOfField,
  type PolicyDraftState,
  type PolicyField,
  type PolicyForm,
  type SavedPolicy,
} from "./governance-model";
import { VISIBLE_RULE_IDS, type VisibleRuleId } from "./rules-for-ai-panes";

export function changedRuleFields(
  base: SavedPolicy,
  form: PolicyForm,
): readonly PolicyField[] {
  const saved = formOf(base);
  const fields = [...VISIBLE_RULE_IDS, "approvalRequiredActions"] as const;
  return fields.filter(
    (field) => wordsOfField(saved, field) !== wordsOfField(form, field),
  );
}

export function hasUnsavedRuleChanges(state: PolicyDraftState): boolean {
  return (
    state.kind !== "viewing" && changedRuleFields(state.base, state).length > 0
  );
}

export function needsApprovalImpactWarning(
  base: PolicyLayerRulesDto,
  next: PolicyLayerRulesDto,
): boolean {
  return (
    (next.maxApprovalTtlSeconds !== undefined &&
      (base.maxApprovalTtlSeconds === undefined ||
        next.maxApprovalTtlSeconds < base.maxApprovalTtlSeconds)) ||
    (next.blockedActions?.some(
      (action) => !base.blockedActions?.includes(action),
    ) ??
      false)
  );
}

export function needsWorkspaceHoldConfirm(
  target: PolicyTargetDto,
  base: PolicyLayerRulesDto,
  next: PolicyLayerRulesDto,
): boolean {
  return (
    target.scope === "workspace" && base.paused !== true && next.paused === true
  );
}

export function isOvernightQuietWindow(start: string, end: string): boolean {
  const from = parseUtcClock(start);
  const to = parseUtcClock(end);
  return (
    from !== undefined &&
    to !== undefined &&
    clockToMinutes(to) < clockToMinutes(from)
  );
}

function blockedActionsError(actions: readonly string[]) {
  if (actions.length > 32) return "Enter up to 32 actions.";
  const invalid = actions.find(
    (action) => !/^[a-z][a-z0-9_.:-]{0,63}$/.test(action),
  );
  if (invalid !== undefined)
    return `Check the action name “${invalid}”. Start with a lowercase letter and use up to 64 characters. Use only lowercase English letters, numbers, dots, underscores, colons and hyphens.`;
  return undefined;
}

export function parseBlockedActionsInput(raw: string) {
  const names = raw
    .split(/[,\r\n]/)
    .map((name) => name.trim())
    .filter(Boolean);
  const actions = [...new Set(names)];
  return { actions, error: blockedActionsError(actions) };
}

export const RULE_LIMITS = {
  maxHopDepth: [0, 10],
  maxWorkflowMessages: [1, 200],
  burstPerMinute: [1, 120],
  wakeRatePerMinute: [1, 600],
  maxApprovalTtlSeconds: [300, 604800],
} as const;

export type RuleFormErrors = Partial<Record<VisibleRuleId, string>>;

export function validateRuleForm(
  form: PolicyForm,
  base: SavedPolicy,
): RuleFormErrors {
  const errors: RuleFormErrors = {};
  for (const field of VISIBLE_RULE_IDS) {
    if (
      field === "quiet" ||
      field === "wakeMode" ||
      field === "paused" ||
      field === "blockedActions"
    )
      continue;
    const value = form.rules[field];
    if (
      value === undefined ||
      (field === "wakeRatePerMinute" && value === null)
    )
      continue;
    const [min, max] = RULE_LIMITS[field];
    if (
      value === null ||
      !Number.isInteger(value) ||
      value < min ||
      value > max
    )
      errors[field] = `Enter a whole number from ${min} to ${max}.`;
  }
  const error = blockedActionsError(form.rules.blockedActions ?? []);
  if (error) errors.blockedActions = error;
  if (
    form.quiet.kind === "window" &&
    wordsOfField(form, "quiet") !== wordsOfField(formOf(base), "quiet")
  ) {
    const { start, end } = form.quiet;
    if (!parseUtcClock(start) || !parseUtcClock(end))
      errors.quiet = "Enter both times in UTC, from 00:00 to 23:59.";
    else if (start === end)
      errors.quiet = "Choose different start and end times.";
  }
  return errors;
}
