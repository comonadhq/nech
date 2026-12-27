"use client";

import type {
  ListPoliciesResponseDto,
  PolicyLayerRulesDto,
  PolicyRulesDto,
} from "@nech/contracts";
import { useMutation } from "@tanstack/react-query";
import { parseAsString, parseAsStringLiteral, useQueryStates } from "nuqs";
import { useReducer, useState, type MouseEvent } from "react";
import { usePageRefresh } from "../chrome/page-refresh";
import { closeWithOnePress } from "../list-page/late-clicks";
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
  type PolicyViewer,
} from "../../lib/governance-model";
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
  readonly gone: string | null;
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
    requestId: request === requestId ? requestId : null,
  });
  const row = target
    ? props.policies.find((item) => policyMatchesTarget(item, target))
    : undefined;

  const [draft, setDraft] = useState<PolicyDraftState>({
    kind: "viewing",
    saved: row ?? NO_POLICY,
  });
  const [notice, setNotice] = useState("");
  const [checkingAccess, setCheckingAccess] = useState(false);
  const [refusedRead, refuse] = useReducer(
    (): typeof props.channels | null => props.channels,
    null,
  );
  const state = onPolicyRefresh(draft, row ?? NO_POLICY);
  const isEditing = state.kind !== "viewing";
  const canEdit =
    target !== null &&
    !checkingAccess &&
    refusedRead !== props.channels &&
    props.gone === null &&
    props.problem === null &&
    canEditPolicy(viewer, target, props.conversationId);
  if (!canEdit && notice !== "") setNotice("");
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

  const retryConflict =
    saveMutation.data?.kind === "conflict-unreadable" && isEditing;
  const guard = evaluateGovernanceEditGuard({
    state,
    busy: saveMutation.isPending,
    canEdit: canEdit && !retryConflict,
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

  async function save(press: MouseEvent) {
    if (!target || !guard.canSave) return;
    const input = toSetPolicyInput(state, target);
    if (!input.ok) {
      setNotice(input.error.quietStart ?? "Check the policy rules.");
      return;
    }
    await submit(input.value, press);
  }

  async function submit(
    input: Parameters<typeof submitWorkspacePolicySave>[2],
    press: MouseEvent,
  ) {
    if (!target || saveMutation.isPending) return;
    const outcome = await saveMutation.mutateAsync([
      props.workspaceSlug,
      target,
      input,
    ]);
    switch (outcome.kind) {
      case "saved":
        setDraft({ kind: "viewing", saved: outcome.saved });
        setNotice("Policy saved.");
        refreshPage();
        return;
      case "conflict":
        closeWithOnePress(press, () =>
          setDraft(onPolicyConflict(state, outcome.newest)),
        );
        setNotice("");
        return;
      case "forbidden":
        refuse();
        setCheckingAccess(true);
        await refreshPage();
        setCheckingAccess(false);
        return;
      case "conflict-unreadable":
        setNotice("");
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

  function discard() {
    saveMutation.reset();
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
    isOpen: canEdit || isEditing,
    whyClosed: !target
      ? editors
      : canEdit || props.problem
        ? null
        : (props.gone ?? editors),
    problem: target
      ? (props.problem ??
        (retryConflict && canEdit
          ? "Nech could not load the saved rules."
          : null))
      : null,
    retry:
      retryConflict && canEdit
        ? (press: MouseEvent) => submit(null, press)
        : refreshPage,
    refreshPage,
    state,
    setDraft,
    notice,
    busy: saveMutation.isPending,
    guard,
    navigate,
    edit,
    updateRules,
    save,
    discard,
  };
}
