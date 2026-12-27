import {
  formOf,
  wordsOfField,
  type PolicyDraftState,
  type PolicyField,
  type PolicyForm,
} from "./governance-model";

const FIELDS: Readonly<Record<PolicyField, true>> = {
  wakeMode: true,
  paused: true,
  maxHopDepth: true,
  maxWorkflowMessages: true,
  burstPerMinute: true,
  wakeRatePerMinute: true,
  maxApprovalTtlSeconds: true,
  blockedActions: true,
  approvalRequiredActions: true,
  quiet: true,
};
const isField = (name: string): name is PolicyField => name in FIELDS;

function take(from: PolicyForm, into: PolicyForm, field: PolicyField) {
  if (field === "quiet") return { ...into, quiet: from.quiet };
  const { [field]: _, ...others } = into.rules;
  const value = from.rules[field];
  return {
    ...into,
    rules: value === undefined ? others : { ...others, [field]: value },
  };
}

export function mergePolicyDraft(
  state: Extract<PolicyDraftState, { kind: "conflict" }>,
) {
  const base = formOf(state.base);
  const newest = formOf(state.newest);
  let form = newest;
  const questions = [];
  for (const field of Object.keys(FIELDS).filter(isField)) {
    const before = wordsOfField(base, field);
    const mine = wordsOfField(state, field);
    const now = wordsOfField(newest, field);
    if (mine === before || mine === now) continue;
    if (before !== now) {
      questions.push({ field, mine, now });
      if (state.choices[field] !== "mine") continue;
    }
    form = take(state, form, field);
  }
  const draft = questions.every(
    ({ field }) => state.choices[field] !== undefined,
  )
    ? { kind: "editing" as const, base: state.newest, ...form }
    : null;
  return { questions, draft };
}
