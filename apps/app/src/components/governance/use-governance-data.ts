"use client";

import type {
  ListPoliciesResponseDto,
  PolicyLayerRulesDto,
  PolicyRulesDto,
} from "@nech/contracts";
import { useMutation } from "@tanstack/react-query";
import { parseAsString, parseAsStringLiteral, useQueryStates } from "nuqs";
import { useState } from "react";
import { usePageRefresh } from "../chrome/page-refresh";
import { managedChannelIds } from "../../lib/contacts-model";
import {
  canEditPolicy,
  describePolicyEditors,
  discardPolicyDraft,
  NO_POLICY,
  onPolicyConflict,
  onPolicyRefresh,
  openPolicyDraft,
  policyMatchesTarget,
  resolvePolicyTarget,
  toSetPolicyInput,
  type PolicyDraftState,
  type PolicyField,
  type PolicyViewer,
} from "../../lib/governance-model";
import { mergePolicyDraft, takeOwnValue } from "../../lib/policy-merge";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { useOptionalQueryClient } from "../providers";
import { useWorkspaceEvent } from "../workspace-chrome";
import { submitWorkspacePolicySave } from "./governance-api";
import {
  CHOOSE_FIRST,
  evaluateGovernanceEditGuard,
  GOVERNANCE_SCOPES,
  isGovernanceScope,
  type GovernanceScope,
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
  readonly problem: string | null;
}

export function useGovernanceData(props: GovernanceClientProps) {
  const refreshPage = usePageRefresh();
  const queryClient = useOptionalQueryClient();
  const [, setUrlState] = useQueryStates(
    {
      scope: parseAsStringLiteral(GOVERNANCE_SCOPES),
      conversationId: parseAsString,
      participantId: parseAsString,
      requestId: parseAsString,
    },
    { shallow: false, history: "push" },
  );

  const params = new URLSearchParams(props.query);
  const rawScope = params.get("scope");
  const scope: GovernanceScope = isGovernanceScope(rawScope)
    ? rawScope
    : "workspace";
  const participantId = params.get("participantId") ?? undefined;
  const requestId = scope === "request" ? params.get("requestId") : null;
  const [request, setRequest] = useState(requestId ?? "");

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
    participantId: participantId ?? null,
    requestId,
  });
  const row = target
    ? props.policies.find((item) => policyMatchesTarget(item, target))
    : undefined;

  const [draft, setDraft] = useState<PolicyDraftState>({
    kind: "viewing",
    saved: row ?? NO_POLICY,
  });
  const [notice, setNotice] = useState("");
  const state = onPolicyRefresh(draft, row ?? NO_POLICY);
  const canEdit =
    target !== null && canEditPolicy(viewer, target, props.conversationId);
  const isOpen =
    state.kind !== "viewing" || (canEdit && props.problem === null);
  const editors = target
    ? describePolicyEditors(viewer, target, props.conversationId)
    : CHOOSE_FIRST[scope];

  useWorkspaceEvent(["governance", "effective-policy"], refreshPage);

  const saveMutation = useMutation(
    {
      mutationFn: (input: Parameters<typeof submitWorkspacePolicySave>) =>
        submitWorkspacePolicySave(input[0], input[1], input[2]),
    },
    queryClient,
  );

  const guard = evaluateGovernanceEditGuard({
    state,
    busy: saveMutation.isPending,
    canEdit,
  });

  function navigate(
    next: string,
    values: {
      readonly conversationId?: string;
      readonly participantId?: string;
      readonly requestId?: string;
    } = {},
  ) {
    if (!isGovernanceScope(next)) return;
    void setUrlState({
      scope: next,
      conversationId: values.conversationId ?? null,
      participantId: values.participantId ?? null,
      requestId: values.requestId ?? null,
    });
  }

  function edit() {
    if (!target) return;
    setDraft(openPolicyDraft(state, viewer, target, props.conversationId));
    setNotice("");
  }

  function updateRules(rules: PolicyLayerRulesDto) {
    if (state.kind === "editing") {
      setDraft({ ...state, rules: { ...state.rules, ...rules } });
    }
  }

  async function save() {
    if (!target || saveMutation.isPending) return;
    const input = toSetPolicyInput(state, target);
    if (!input.ok) {
      setNotice(input.error.quietStart ?? "Check the policy rules.");
      return;
    }
    const outcome = await saveMutation.mutateAsync([
      props.workspaceSlug,
      target,
      input.value,
    ]);
    switch (outcome.kind) {
      case "saved":
        setDraft({ kind: "viewing", saved: outcome.saved });
        setNotice("Policy saved.");
        refreshPage();
        return;
      case "conflict":
        setDraft(onPolicyConflict(state, outcome.newest));
        setNotice("");
        return;
      case "forbidden":
        setNotice(editors);
        refreshPage();
        return;
      case "conflict-unreadable":
        setNotice("Unable to read the current version. Try again.");
        return;
      case "error":
        setNotice("Unable to save. Check the policy fields.");
        return;
      default: {
        const unreachable: never = outcome;
        return unreachable;
      }
    }
  }

  function reloadConflict() {
    setDraft(mergePolicyDraft(state));
  }

  function discard() {
    setDraft(discardPolicyDraft(state));
    setNotice("");
    refreshPage();
  }

  return {
    scope,
    participantId,
    request,
    setRequest,
    target,
    isOpen,
    whyClosed: props.problem ?? editors,
    canEdit,
    state,
    setDraft,
    takeOwn: (field: PolicyField) => setDraft(takeOwnValue(state, field)),
    notice: canEdit ? notice : "",
    busy: saveMutation.isPending,
    guard,
    navigate,
    edit,
    updateRules,
    save,
    reloadConflict,
    discard,
  };
}
