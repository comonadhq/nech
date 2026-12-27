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

export function mergePolicyDraft(state: PolicyDraftState): PolicyDraftState {
  if (state.kind !== "conflict") return state;
  const [base, newest] = [formOf(state.base), formOf(state.newest)];
  const differs = (one: PolicyForm, other: PolicyForm, field: PolicyField) =>
    wordsOfField(one, field) !== wordsOfField(other, field);
  const mine = Object.keys(FIELDS)
    .filter(isField)
    .filter((field) => differs(state, base, field));
  const clashes = mine.filter(
    (field) => differs(newest, base, field) && differs(state, newest, field),
  );
  return {
    kind: "editing",
    base: state.newest,
    ...mine
      .filter((field) => !clashes.includes(field))
      .reduce((form, field) => take(state, form, field), newest),
    clashes: clashes.map((field) => ({
      field,
      mine: take(state, newest, field),
    })),
  };
}

export function takeOwnValue(
  state: PolicyDraftState,
  field: PolicyField,
): PolicyDraftState {
  if (state.kind !== "editing") return state;
  const clash = state.clashes.find((one) => one.field === field);
  if (clash === undefined) return state;
  return {
    ...state,
    ...take(clash.mine, state, field),
    clashes: state.clashes.filter((one) => one !== clash),
  };
}
