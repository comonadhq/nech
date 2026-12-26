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
  minutesToClock,
  onPolicyRefresh,
  onPolicySaveResult,
  openPolicyDraft,
  policyMatchesTarget,
  rebasePolicyDraft,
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
  const participantId =
    params.get("participantId") ?? props.participants[0]?.participantId;
  const requestId = params.get("requestId");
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
    conversationId: props.conversationId,
    participantId: participantId ?? null,
    requestId,
  });
  const row = target
    ? props.policies.find((item) => policyMatchesTarget(item, target))
    : undefined;

  const [draft, setDraft] = useState<PolicyDraftState>({
    kind: "viewing",
    serverVersion: row?.version ?? 0,
  });
  const [notice, setNotice] = useState("");
  const state = onPolicyRefresh(draft, row?.version ?? 0);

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
    const opened = openPolicyDraft(state, viewer, target, props.conversationId);
    const rules = row?.rules ?? {};
    const window = rules.quietWindow ?? rules.quietWindows?.[0];
    if (opened.kind === "editing") {
      setDraft({
        ...opened,
        rules,
        quiet: window
          ? {
              kind: "window",
              start: minutesToClock(window.startMinute),
              end: minutesToClock(window.endMinute),
            }
          : { kind: "none" },
      });
    }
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
        setDraft(onPolicySaveResult(state, 200, outcome.version));
        setNotice("Policy saved.");
        refreshPage();
        return;
      case "conflict":
        setDraft(onPolicySaveResult(state, 409, outcome.serverVersion));
        setNotice("");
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
    setDraft(rebasePolicyDraft(state));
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
    row,
    canEdit: Boolean(
      target && canEditPolicy(viewer, target, props.conversationId),
    ),
    editors: target
      ? describePolicyEditors(viewer, target, props.conversationId)
      : null,
    state,
    setDraft,
    notice,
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
