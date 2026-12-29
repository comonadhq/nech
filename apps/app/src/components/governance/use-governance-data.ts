"use client";

import type {
  GetConnectLimitsResponseDto,
  ListPoliciesResponseDto,
  PolicyRulesDto,
  RequestSummaryDto,
} from "@nech/contracts";
import { useMutation } from "@tanstack/react-query";
import { useReducer, useRef, useState, type MouseEvent } from "react";
import { usePageRefresh } from "../chrome/page-refresh";
import { closeWithOnePress } from "../list-page/late-clicks";
import { managedChannelIds } from "../../lib/contacts-model";
import {
  canEditPolicy,
  describePolicyEditors,
  formOf,
  NO_POLICY,
  onPolicyConflict,
  openPolicyDraft,
  policyMatchesTarget,
  resolvePolicyTarget,
  toSetPolicyInput,
  type PolicyDraftState,
  type PolicyViewer,
  type SavedPolicy,
} from "../../lib/governance-model";
import {
  changedRuleFields,
  hasUnsavedRuleChanges,
  validateRuleForm,
  type VisibleRuleId,
} from "../../lib/rules-for-ai-model";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { useOptionalQueryClient } from "../providers";
import { useWorkspaceEvent } from "../workspace-chrome";
import { submitWorkspacePolicySave } from "./governance-api";
import {
  CHOOSE_FIRST,
  evaluateGovernanceEditGuard,
  isGovernanceScope,
} from "./governance-view-model";

export interface GovernanceClientProps {
  readonly workspaceSlug: string;
  readonly query: string;
  readonly role: PolicyViewer["role"];
  readonly channels: WorkspaceShellView["channels"];
  readonly direct: WorkspaceShellView["directMessages"];
  readonly participants: WorkspaceShellView["participants"];
  readonly policies: ListPoliciesResponseDto["items"];
  readonly conversationId: string | null;
  readonly effective: PolicyRulesDto | null;
  readonly effectiveProblem: string | null;
  readonly gone: string | null;
  readonly problem: string | null;
  readonly initialGuestLimits?: GetConnectLimitsResponseDto | null;
  readonly requestTitle?: string | null;
  readonly requests?: readonly Pick<
    RequestSummaryDto,
    "title" | "id" | "conversationId"
  >[];
}

export type GovernanceData = ReturnType<typeof useGovernanceData>;
const UNKNOWN = "Nech could not confirm the change.";

export function useGovernanceData(props: GovernanceClientProps) {
  const refreshPage = usePageRefresh();
  const queryClient = useOptionalQueryClient();
  const params = new URLSearchParams(props.query);
  const rawScope = params.get("scope");
  const scope = isGovernanceScope(rawScope) ? rawScope : "workspace";
  const viewer: PolicyViewer = {
    role: props.role,
    managedConversationIds: managedChannelIds(
      props.channels,
      props.role !== "member",
    ),
    channelIds: new Set(props.channels.map((c) => c.conversationId)),
  };
  const target = resolvePolicyTarget(scope, {
    conversationId: params.get("conversationId"),
    participantId: params.get("participantId"),
    requestId: scope === "request" ? params.get("requestId") : null,
  });
  const row = target
    ? props.policies.find((item) => policyMatchesTarget(item, target))
    : undefined;
  const [saved, remember] = useState<SavedPolicy>(row ?? NO_POLICY);
  const current = row && row.version > saved.version ? row : saved;
  if (current !== saved) remember(current);
  const [draft, setDraft] = useState<PolicyDraftState | null>(null);
  const [field, setField] = useState<VisibleRuleId | null>(null);
  const [raw, setRaw] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [checkingAccess, setCheckingAccess] = useState(false);
  const [refusedRead, refuse] = useReducer(
    (): typeof props.channels | null => props.channels,
    null,
  );
  const [retryRead, setRetryRead] = useState<"verify" | "compare" | null>(null);
  const running = useRef(false);
  const readable = target !== null && !props.gone && !props.problem;
  const canEdit =
    readable &&
    !checkingAccess &&
    refusedRead !== props.channels &&
    canEditPolicy(viewer, target, props.conversationId);
  const editors = target
    ? describePolicyEditors(viewer, target, props.conversationId)
    : CHOOSE_FIRST[scope];
  const whyClosed = props.gone ?? (props.problem || canEdit ? null : editors);
  useWorkspaceEvent(["governance", "effective-policy"], "router");
  const mutation = useMutation(
    {
      mutationFn: (input: Parameters<typeof submitWorkspacePolicySave>) =>
        submitWorkspacePolicySave(...input),
      retry: false,
    },
    queryClient,
  );
  const viewing = { kind: "viewing" as const, saved: current };
  const state = draft ?? viewing;
  const busy = mutation.isPending;
  const guard = evaluateGovernanceEditGuard({
    state,
    busy,
    canEdit: canEdit && !retryRead,
  });
  const changed =
    hasUnsavedRuleChanges(state) ||
    state.kind === "conflict" ||
    retryRead !== null;

  function begin(rule: VisibleRuleId) {
    if (field === rule && draft) return;
    if (!target || !canEdit) return;
    setRaw(null);
    setField(rule);
    setDraft(openPolicyDraft(viewing, viewer, target, props.conversationId));
  }
  function discard() {
    setDraft(null);
    setField(null);
    setRaw(null);
    setRetryRead(null);
    setNotice("");
    mutation.reset();
  }
  function apply(next: PolicyDraftState) {
    setRaw(null);
    setDraft(next);
  }
  async function save(press: MouseEvent) {
    if (
      !target ||
      !guard.canSave ||
      state.kind !== "editing" ||
      Object.keys(validateRuleForm(state, state.base)).length
    )
      return;
    const input = toSetPolicyInput(state, target);
    if (input.ok) await submit(input.value, press);
  }
  async function submit(
    input: Parameters<typeof submitWorkspacePolicySave>[2],
    press: MouseEvent,
  ) {
    if (!target || running.current || state.kind !== "editing") return;
    running.current = true;
    setNotice("");
    try {
      const outcome = await mutation.mutateAsync([
        props.workspaceSlug,
        target,
        input,
      ]);
      setRetryRead(null);
      switch (outcome.kind) {
        case "saved":
          remember(outcome.saved);
          setDraft(null);
          setRaw(null);
          setNotice("Rule saved.");
          void refreshPage();
          return;
        case "conflict":
          remember(outcome.newest);
          closeWithOnePress(press, () =>
            setDraft(onPolicyConflict(state, outcome.newest)),
          );
          return;
        case "unknown": {
          setNotice(UNKNOWN);
          const newest = outcome.newest;
          if (!newest || newest.version < state.base.version) {
            setRetryRead("verify");
            return;
          }
          remember(newest);
          if (field && !changedRuleFields(newest, state).includes(field)) {
            setDraft(null);
            setRaw(null);
          } else if (newest.version !== state.base.version) {
            closeWithOnePress(press, () =>
              setDraft(onPolicyConflict(state, newest)),
            );
          }
          return;
        }
        case "forbidden":
          refuse();
          setCheckingAccess(true);
          await refreshPage();
          setCheckingAccess(false);
          return;
        case "conflict-unreadable":
          setRetryRead("compare");
          return;
        case "error":
          setNotice(
            "Nech could not save this rule. Check the value and try again.",
          );
          return;
        default:
          return outcome satisfies never;
      }
    } finally {
      running.current = false;
    }
  }
  return {
    scope,
    target,
    readable,
    canEdit,
    whyClosed,
    field,
    state,
    current,
    form: formOf(current),
    raw,
    edit: (next: PolicyDraftState, text: string | null) => {
      setNotice("");
      setRaw(text);
      setDraft(next);
    },
    changed,
    problem:
      props.problem ??
      (retryRead && canEdit ? "Nech could not load the saved rules." : null),
    retry:
      retryRead && canEdit
        ? (press: MouseEvent) => submit(retryRead, press)
        : refreshPage,
    refreshPage,
    setDraft,
    apply,
    notice,
    busy,
    guard,
    begin,
    save,
    discard,
  };
}
