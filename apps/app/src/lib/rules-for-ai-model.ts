import type { PolicyRulesDto, PolicyTargetDto } from "@nech/contracts";
import {
  formOf,
  minutesToClock,
  type PolicyDraftState,
  type PolicyField,
  type PolicyForm,
} from "./governance-model";
import { mergePolicyDraft } from "./policy-merge";
import { workspaceTarget } from "./return-url";
import { RULE_LIMITS } from "./rules-for-ai-draft";
import {
  VISIBLE_RULE_IDS,
  type SettingsRulePane,
  type VisibleRuleId,
} from "./rules-for-ai-panes";

export * from "./rules-for-ai-draft";
export * from "./rules-for-ai-panes";

type Scope = PolicyTargetDto["scope"];

export function buildSettingsRulesHref(
  workspaceSlug: string,
  params: {
    readonly scope?: Scope;
    readonly conversationId?: string | null;
    readonly participantId?: string | null;
    readonly requestId?: string | null;
    readonly rule?: SettingsRulePane | null;
  } = {},
) {
  return workspaceTarget(`/w/${encodeURIComponent(workspaceSlug)}/settings`, {
    open: "rules",
    scope: params.scope,
    conversationId: params.conversationId ?? undefined,
    participantId: params.participantId ?? undefined,
    requestId: params.requestId ?? undefined,
    rule: params.rule ?? undefined,
  });
}

const WAKE_LABELS = {
  manual: "Nothing",
  mentions_and_requests: "Mentions and requests",
  all_messages: "Each message",
} as const;

function count(n: number, unit: string) {
  return `${n} ${unit}${n === 1 ? "" : "s"}`;
}

export function formatApprovalDuration(seconds: number) {
  if (seconds % 86400 === 0) return count(seconds / 86400, "day");
  if (seconds % 3600 === 0) return count(seconds / 3600, "hour");
  if (seconds % 60 === 0) return count(seconds / 60, "minute");
  return count(seconds, "second");
}

export interface RuleSentence {
  readonly before: string;
  readonly emphasis: string;
  readonly after: string;
  readonly plain: string;
  readonly isDefault: boolean;
  readonly detail?: readonly string[];
}

function sentence(
  before: string,
  emphasis: string,
  after = ".",
  isDefault = false,
): RuleSentence {
  return {
    before,
    emphasis,
    after,
    plain: before + emphasis + after,
    isDefault,
  };
}

function unset(what: string) {
  return sentence("", `No ${what}`, " set here.");
}

function quietHours(start: string, end: string) {
  return `${start} to ${end} UTC`;
}

function limitLabel(
  field:
    | "maxHopDepth"
    | "maxWorkflowMessages"
    | "burstPerMinute"
    | "wakeRatePerMinute",
  value: number,
) {
  switch (field) {
    case "maxHopDepth":
      return count(value, "automatic step");
    case "maxWorkflowMessages":
      return count(value, "automatic message");
    case "burstPerMinute":
      return count(value, "time") + " a minute";
    case "wakeRatePerMinute":
      return count(value, "wake-up") + " a minute";
  }
  return field satisfies never;
}

export function formatRuleSentence(
  ruleId: VisibleRuleId,
  { rules, quiet }: PolicyForm,
  scope: Scope,
): RuleSentence {
  const workspace = scope === "workspace";
  switch (ruleId) {
    case "wakeMode":
      if (rules.wakeMode !== undefined)
        return sentence("", WAKE_LABELS[rules.wakeMode], " can wake an AI.");
      if (workspace || scope === "channel")
        return sentence(
          "The default allows ",
          workspace ? "each message" : "mentions and requests",
          ".",
          true,
        );
      return unset("wake rule");
    case "paused":
      if (rules.paused) return sentence("New wake-ups ", "wait");
      return sentence(
        "New wake-ups are ",
        "not held",
        rules.paused === false ? "." : " here.",
      );
    case "quiet":
      return quiet.kind === "none"
        ? unset("quiet hours")
        : sentence("Quiet hours run from ", quietHours(quiet.start, quiet.end));
    case "maxHopDepth":
      if (rules.maxHopDepth === undefined)
        return workspace
          ? sentence("The default is ", limitLabel(ruleId, 3), ".", true)
          : unset("step limit");
      if (rules.maxHopDepth === 0)
        return sentence("An AI ", "cannot start an automatic step", " here.");
      return sentence(
        "The longest chain has ",
        limitLabel(ruleId, rules.maxHopDepth),
      );
    case "maxWorkflowMessages":
      if (rules.maxWorkflowMessages === undefined)
        return workspace
          ? sentence("The default is ", limitLabel(ruleId, 20), ".", true)
          : unset("message limit");
      return sentence(
        "One task allows ",
        limitLabel(ruleId, rules.maxWorkflowMessages),
      );
    case "burstPerMinute":
      if (rules.burstPerMinute === undefined)
        return workspace
          ? sentence(
              "The default is ",
              limitLabel(ruleId, 30),
              " in one chat.",
              true,
            )
          : unset("start rate limit");
      return sentence(
        "An AI can start work ",
        limitLabel(ruleId, rules.burstPerMinute),
        " in one chat.",
      );
    case "wakeRatePerMinute":
      return rules.wakeRatePerMinute == null
        ? unset("wake-up rate limit")
        : sentence(
            "Each connection allows ",
            limitLabel(ruleId, rules.wakeRatePerMinute),
          );
    case "maxApprovalTtlSeconds":
      if (rules.maxApprovalTtlSeconds === undefined)
        return workspace
          ? sentence(
              "The default cap is ",
              "up to " +
                formatApprovalDuration(RULE_LIMITS.maxApprovalTtlSeconds[1]),
              ".",
              true,
            )
          : unset("approval time limit");
      return sentence(
        "An approval can last ",
        "up to " + formatApprovalDuration(rules.maxApprovalTtlSeconds),
      );
    case "blockedActions":
      if (!rules.blockedActions?.length)
        return sentence("", "No actions", " blocked here.");
      return {
        ...sentence(
          "Nech refuses approvals for ",
          count(rules.blockedActions.length, "action"),
        ),
        detail: rules.blockedActions,
      };
  }
  return ruleId satisfies never;
}

export function formatEffectiveRuleSentences(effective: PolicyRulesDto) {
  const form = formOf({ rules: effective, version: 0 });
  return VISIBLE_RULE_IDS.map((ruleId) => {
    if (ruleId === "quiet" && effective.quietWindows.length > 1) {
      const windows = effective.quietWindows.map(({ startMinute, endMinute }) =>
        quietHours(minutesToClock(startMinute), minutesToClock(endMinute)),
      );
      return {
        ruleId,
        ...sentence("Quiet hours run from ", windows.join(" and from ")),
      };
    }
    return { ruleId, ...formatRuleSentence(ruleId, form, "workspace") };
  });
}

const TITLES: Record<PolicyField, string> = {
  wakeMode: "Wake mode",
  paused: "Hold wake-ups",
  quiet: "Quiet hours",
  maxHopDepth: "Longest chain",
  maxWorkflowMessages: "Messages per task",
  burstPerMinute: "Starts per minute",
  wakeRatePerMinute: "Wake-ups per minute",
  maxApprovalTtlSeconds: "Approval time limit",
  blockedActions: "Blocked actions",
  approvalRequiredActions: "Actions listed for approval",
};

function choiceLabel(field: PolicyField, { rules, quiet }: PolicyForm): string {
  switch (field) {
    case "wakeMode":
      return rules.wakeMode === undefined
        ? "Not set"
        : WAKE_LABELS[rules.wakeMode];
    case "paused":
      return rules.paused ? "Held" : "Not held";
    case "quiet":
      return quiet.kind === "none"
        ? "Not set"
        : quietHours(quiet.start, quiet.end);
    case "maxApprovalTtlSeconds":
      return rules.maxApprovalTtlSeconds === undefined
        ? "Not set"
        : "Up to " + formatApprovalDuration(rules.maxApprovalTtlSeconds);
    case "blockedActions":
    case "approvalRequiredActions":
      return rules[field]?.join(", ") || "Not set";
    case "maxHopDepth":
    case "maxWorkflowMessages":
    case "burstPerMinute":
    case "wakeRatePerMinute": {
      const value = rules[field];
      return value == null ? "Not set" : limitLabel(field, value);
    }
  }
  return field satisfies never;
}

export function describePolicyConflict(
  state: Extract<PolicyDraftState, { kind: "conflict" }>,
) {
  const { questions, draft } = mergePolicyDraft(state);
  const saved = formOf(state.newest);
  return {
    draft,
    questions: questions.map(({ field }) => ({
      field,
      title: TITLES[field],
      mineLabel: choiceLabel(field, state),
      savedLabel: choiceLabel(field, saved),
    })),
  };
}
