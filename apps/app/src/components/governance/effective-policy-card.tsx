import type { PolicyRulesDto } from "@nech/contracts";
import type * as React from "react";
import {
  formatEffectiveRuleSentences,
  type RuleSentence,
} from "../../lib/rules-for-ai-model";
import { RulePane } from "./policy-editor-card";

export function Sentence({ value }: { readonly value: RuleSentence }) {
  return (
    <span>
      {value.before}
      <strong className="text-accent">{value.emphasis}</strong>
      {value.after}
    </span>
  );
}

export function EffectivePolicyCard({
  title,
  chat,
  effective,
  problem,
  close,
}: {
  readonly title: string;
  readonly chat: string;
  readonly effective: PolicyRulesDto | null;
  readonly problem: React.ReactNode;
  readonly close: () => void;
}) {
  return (
    <RulePane title={title} close={close}>
      <p>These are the combined rules for you in {chat}.</p>
      {problem ??
        (effective ? (
          formatEffectiveRuleSentences(effective).map((value) => (
            <div key={value.ruleId}>
              <Sentence value={value} />
              {value.detail ? <p>{value.detail.join(", ")}</p> : null}
            </div>
          ))
        ) : (
          <p>Choose a chat to see your rules.</p>
        ))}
    </RulePane>
  );
}
