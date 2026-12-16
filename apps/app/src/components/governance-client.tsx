"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import type {
  PolicyTargetDto,
  PolicyRulesDto,
  ListPoliciesResponseDto,
  PolicyLayerRulesDto,
} from "@nech/contracts";
import {
  Button,
  Card,
  Alert,
  AlertDescription,
  Checkbox,
  Label,
  Tabs,
  TabsList,
  TabsTab,
  TabsPanel,
} from "@nech/ui";
import { Choice, TextField, useWorkspaceEvent } from "./workspace-chrome";
import type { WorkspaceShellView } from "../lib/workspace-shell-model";
import {
  canEditPolicy,
  discardPolicyDraft,
  governanceResponses,
  minutesToClock,
  onPolicyRefresh,
  onPolicySaveResult,
  openPolicyDraft,
  rebasePolicyDraft,
  toSetPolicyInput,
  workspaceRequest,
  type PolicyDraftState,
  type PolicyViewer,
} from "../lib/governance-model";
import { UUID_PATTERN } from "../lib/return-url";
type Props = {
  workspaceSlug: string;
  query: string;
  role: PolicyViewer["role"];
  channels: WorkspaceShellView["channels"];
  direct: WorkspaceShellView["directMessages"];
  participants: WorkspaceShellView["participants"];
  policies: ListPoliciesResponseDto["items"];
  conversationId: string | null;
  effective: PolicyRulesDto | null;
};
function targetKey(t: PolicyTargetDto) {
  switch (t.scope) {
    case "workspace":
      return t.scope;
    case "participant":
      return t.participantId;
    case "request":
      return t.requestId;
    case "channel":
      return t.conversationId;
  }
  const unreachable: never = t;
  return unreachable;
}
export function GovernanceClient({
  workspaceSlug,
  query,
  role,
  channels,
  direct,
  participants,
  policies,
  conversationId,
  effective,
}: Props) {
  const router = useRouter(),
    params = new URLSearchParams(query);
  const scope = params.get("scope") ?? "workspace",
    participantId =
      params.get("participantId") ?? participants[0]?.participantId,
    requestId = params.get("requestId");
  const [request, setRequest] = useState(requestId ?? "");
  const viewer = {
    role,
    managedConversationIds: new Set(
      channels
        .filter((c) => c.viewerRole === "owner")
        .map((c) => c.conversationId),
    ),
    directConversationIds: new Set(direct.map((d) => d.conversationId)),
  };
  const target: PolicyTargetDto | null =
    scope === "workspace"
      ? { scope }
      : scope === "participant" && participantId
        ? { scope, participantId }
        : scope === "channel" && conversationId
          ? { scope, conversationId }
          : scope === "request" && requestId
            ? { scope, requestId }
            : null;
  const matches = (row: ListPoliciesResponseDto["items"][number]) =>
    target !== null &&
    row.target.scope === target.scope &&
    targetKey(row.target) === targetKey(target);
  const row = policies.find(matches);
  const [draft, setDraft] = useState<PolicyDraftState>({
    kind: "viewing",
    serverVersion: row?.version ?? 0,
  });
  const [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false);
  const state = onPolicyRefresh(draft, row?.version ?? 0);
  useWorkspaceEvent(["governance", "effective-policy"], () => router.refresh());
  function navigate(next: string, values: Record<string, string> = {}) {
    router.push(
      "/w/" +
        workspaceSlug +
        "/governance?" +
        new URLSearchParams({ scope: next, ...values }),
    );
  }
  function edit() {
    if (!target) return;
    const opened = openPolicyDraft(state, viewer, target, conversationId);
    const rules = row?.rules ?? {},
      window = rules.quietWindow ?? rules.quietWindows?.[0];
    if (opened.kind === "editing")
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
    setNotice("");
  }
  function update(rules: PolicyLayerRulesDto) {
    if (state.kind === "editing")
      setDraft({ ...state, rules: { ...state.rules, ...rules } });
  }
  async function save() {
    if (!target || busy) return;
    const input = toSetPolicyInput(state, target);
    if (!input.ok) {
      setNotice(input.error.quietStart ?? "Check the policy rules.");
      return;
    }
    setBusy(true);
    const { status, data } = await workspaceRequest(
      workspaceSlug,
      "policies",
      input.value,
    );
    if (status === 409) {
      const latest = await workspaceRequest(
        workspaceSlug,
        "policies?" +
          new URLSearchParams({
            scope: target.scope,
            ...(target.scope === "channel"
              ? { conversationId: target.conversationId }
              : {}),
            limit: "200",
          }),
      );
      const current = governanceResponses.listPolicies(latest.data)
        ? latest.data.items.find(matches)
        : null;
      if (current) {
        setDraft(onPolicySaveResult(state, 409, current.version));
        setNotice("");
      } else setNotice("Unable to read the current version. Try again.");
    } else if (status === 200 && governanceResponses.setPolicy(data)) {
      setDraft(onPolicySaveResult(state, 200, data.version));
      setNotice("Policy saved.");
      router.refresh();
    } else setNotice("Unable to save. Check the policy fields.");
    setBusy(false);
  }
  const quiet =
    state.kind !== "viewing" && state.quiet.kind === "window"
      ? state.quiet
      : null;
  return (
    <section className="mx-auto w-full max-w-4xl space-y-5 overflow-y-auto p-6 text-ink">
      <h1 className="text-2xl font-semibold">Governance</h1>
      <Tabs
        value={scope}
        onValueChange={(v) => {
          if (v) navigate(v);
        }}
      >
        <TabsList>
          {["workspace", "channel", "participant", "request"].map((s) => (
            <TabsTab disabled={state.kind !== "viewing"} key={s} value={s}>
              {s}
            </TabsTab>
          ))}
        </TabsList>
        <TabsPanel value={scope} className="space-y-4 pt-4">
          {scope !== "request" ? (
            <Choice
              label="Conversation"
              disabled={state.kind !== "viewing"}
              value={conversationId ?? ""}
              options={[
                ...channels.map((c) => ({
                  id: c.conversationId,
                  label: c.name,
                })),
                ...direct.map((d) => d.conversationId),
              ]}
              onChange={(id) =>
                navigate(scope, {
                  conversationId: id,
                  ...(participantId && scope === "participant"
                    ? { participantId }
                    : {}),
                })
              }
            />
          ) : (
            <>
              <TextField
                label="Request ID"
                value={request}
                onChange={setRequest}
                disabled={state.kind !== "viewing"}
              />
              <Button
                disabled={
                  !UUID_PATTERN.test(request) || state.kind !== "viewing"
                }
                onClick={() => navigate(scope, { requestId: request })}
              >
                Load request
              </Button>
            </>
          )}
          {scope === "participant" ? (
            <Choice
              label="Participant"
              value={participantId ?? ""}
              disabled={state.kind !== "viewing"}
              options={participants.map((p) => ({
                id: p.participantId,
                label: p.displayName,
              }))}
              onChange={(id) =>
                navigate(scope, {
                  participantId: id,
                  ...(conversationId ? { conversationId } : {}),
                })
              }
            />
          ) : null}
          {notice ? (
            <Alert>
              <AlertDescription>{notice}</AlertDescription>
            </Alert>
          ) : null}
          {target && canEditPolicy(viewer, target, conversationId) ? (
            <Card className="space-y-4 p-5">
              <h2 className="text-lg font-semibold">
                Policy · Version {row?.version ?? 0}
              </h2>
              {state.kind === "viewing" ? (
                <Button onClick={edit}>Edit policy</Button>
              ) : (
                <>
                  {state.kind === "conflict" ? (
                    <Alert>
                      <AlertDescription>
                        Conflict. Server version {state.serverVersion}.{" "}
                        <Button
                          onClick={() => setDraft(rebasePolicyDraft(state))}
                        >
                          Reload
                        </Button>
                      </AlertDescription>
                    </Alert>
                  ) : null}
                  <fieldset
                    disabled={busy || state.kind === "conflict"}
                    className="space-y-4"
                  >
                    <Choice
                      label="Wake mode"
                      value={state.rules.wakeMode ?? "inherit"}
                      options={[
                        "inherit",
                        "manual",
                        "mentions_and_requests",
                        "all_messages",
                      ]}
                      onChange={(v) => {
                        if (
                          v === "manual" ||
                          v === "mentions_and_requests" ||
                          v === "all_messages"
                        )
                          update({ wakeMode: v });
                        else {
                          const { wakeMode: _, ...rules } = state.rules;
                          setDraft({ ...state, rules });
                        }
                      }}
                    />
                    <div className="flex gap-2">
                      <Checkbox
                        id="paused"
                        checked={state.rules.paused ?? false}
                        onCheckedChange={(v) => update({ paused: v === true })}
                      />
                      <Label htmlFor="paused">Paused</Label>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      {(
                        [
                          "maxHopDepth",
                          "maxWorkflowMessages",
                          "burstPerMinute",
                          "wakeRatePerMinute",
                          "maxApprovalTtlSeconds",
                        ] as const
                      ).map((k) => (
                        <TextField
                          key={k}
                          label={k}
                          value={String(state.rules[k] ?? "")}
                          onChange={(v) => {
                            if (/^\d+$/.test(v)) update({ [k]: Number(v) });
                            else if (!v) {
                              const { [k]: _, ...rules } = state.rules;
                              setDraft({ ...state, rules });
                            }
                          }}
                        />
                      ))}
                      {(
                        ["blockedActions", "approvalRequiredActions"] as const
                      ).map((k) => (
                        <TextField
                          key={k}
                          label={k}
                          value={state.rules[k]?.join(",") ?? ""}
                          onChange={(v) =>
                            update({ [k]: v ? v.split(",") : [] })
                          }
                        />
                      ))}
                      {(["start", "end"] as const).map((k) => (
                        <TextField
                          key={k}
                          label={"Quiet " + k + " (UTC HH:MM)"}
                          value={quiet?.[k] ?? ""}
                          onChange={(v) => {
                            const next = {
                              start: quiet?.start ?? "",
                              end: quiet?.end ?? "",
                              [k]: v,
                            };
                            setDraft({
                              ...state,
                              quiet:
                                next.start || next.end
                                  ? { kind: "window", ...next }
                                  : { kind: "none" },
                            });
                          }}
                        />
                      ))}
                    </div>
                    <Button
                      disabled={busy || state.kind === "conflict"}
                      onClick={() => void save()}
                    >
                      Save
                    </Button>
                  </fieldset>
                  <Button
                    variant="secondary"
                    disabled={busy}
                    onClick={() => {
                      setDraft(discardPolicyDraft(state));
                      setNotice("");
                      router.refresh();
                    }}
                  >
                    Discard
                  </Button>
                </>
              )}
            </Card>
          ) : null}
        </TabsPanel>
      </Tabs>
      <Card className="space-y-3 p-5">
        <h2 className="text-lg font-semibold">Effective Policy</h2>
        {effective ? (
          <dl>
            {Object.entries(effective).map(([name, value]) => (
              <div
                key={name}
                className="flex justify-between gap-4 border-b py-2"
              >
                <dt>{name}</dt>
                <dd>
                  {name === "quietWindows"
                    ? effective.quietWindows
                        .map(
                          (w) =>
                            minutesToClock(w.startMinute) +
                            " to " +
                            minutesToClock(w.endMinute) +
                            " UTC",
                        )
                        .join(", ") || "None"
                    : String(value ?? "Unlimited")}
                </dd>
              </div>
            ))}
          </dl>
        ) : (
          <p>Select a conversation.</p>
        )}
      </Card>
    </section>
  );
}
