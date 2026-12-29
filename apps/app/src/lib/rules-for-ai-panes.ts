import type { PolicyField } from "./governance-model";

export const VISIBLE_RULE_IDS = [
  "wakeMode",
  "paused",
  "quiet",
  "maxHopDepth",
  "maxWorkflowMessages",
  "burstPerMinute",
  "wakeRatePerMinute",
  "maxApprovalTtlSeconds",
  "blockedActions",
] as const satisfies readonly PolicyField[];
export type VisibleRuleId = (typeof VISIBLE_RULE_IDS)[number];

export const SETTINGS_RULE_PANES = [...VISIBLE_RULE_IDS, "effective"] as const;
export type SettingsRulePane = (typeof SETTINGS_RULE_PANES)[number];
