"use client";

import type { GetConnectLimitsResponseDto } from "@nech/contracts";
import {
  Alert,
  AlertDescription,
  Button,
  Tabs,
  TabsList,
  TabsPanel,
  TabsTab,
} from "@nech/ui";
import type * as React from "react";
import { useWorkspaceChrome } from "../workspace-chrome";
import { EffectivePolicyCard } from "./effective-policy-card";
import { GovernanceScopeControls } from "./governance-scope-controls";
import { GOVERNANCE_SCOPES, nameTarget } from "./governance-view-model";
import { GuestLimitsCard } from "./guest-limits-card";
import { PolicyEditorCard } from "./policy-editor-card";
import {
  useGovernanceData,
  type GovernanceClientProps,
} from "./use-governance-data";

export function GovernancePage({
  workspaceSlug,
  initialGuestLimits,
  children,
}: {
  readonly workspaceSlug: string;
  readonly initialGuestLimits: GetConnectLimitsResponseDto | null;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  const chrome = useWorkspaceChrome();
  return (
    <section className="mx-auto w-full max-w-4xl space-y-5 overflow-y-auto p-4 sm:p-6 text-ink">
      {children}
      {chrome.status === "ready" && chrome.viewer.canManageWorkspace ? (
        <GuestLimitsCard
          workspaceSlug={workspaceSlug}
          initialLimits={initialGuestLimits}
        />
      ) : null}
    </section>
  );
}

export function GovernanceClient(
  props: GovernanceClientProps,
): React.JSX.Element {
  const gov = useGovernanceData(props);

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-semibold">Governance</h1>
      <Tabs
        value={gov.scope}
        onValueChange={(v) => {
          if (v) gov.navigate(v);
        }}
      >
        <TabsList>
          {GOVERNANCE_SCOPES.map((s) => (
            <TabsTab disabled={gov.guard.navigationDisabled} key={s} value={s}>
              {s}
            </TabsTab>
          ))}
        </TabsList>
        <TabsPanel value={gov.scope} className="space-y-4 pt-4">
          <GovernanceScopeControls
            scope={gov.scope}
            navigationDisabled={gov.guard.navigationDisabled}
            conversationId={props.conversationId}
            participantId={gov.participantId}
            request={gov.request}
            setRequest={gov.setRequest}
            channels={props.channels}
            direct={props.direct}
            participants={props.participants}
            onNavigate={gov.navigate}
          />
          {gov.problem ? (
            <Alert tone="danger">
              <AlertDescription>{gov.problem}</AlertDescription>
              <Button variant="secondary" onClick={gov.retry}>
                Try again
              </Button>
            </Alert>
          ) : gov.notice ? (
            <Alert>
              <AlertDescription>{gov.notice}</AlertDescription>
            </Alert>
          ) : null}
          {gov.target !== null && gov.isOpen ? (
            <PolicyEditorCard
              targetName={nameTarget(gov.target, props)}
              state={gov.state}
              setDraft={gov.setDraft}
              whyClosed={gov.whyClosed}
              busy={gov.busy}
              guard={gov.guard}
              onEdit={gov.edit}
              onUpdateRules={gov.updateRules}
              onSave={gov.save}
              onDiscard={gov.discard}
            />
          ) : gov.whyClosed ? (
            <p className="text-sm text-ink-secondary">{gov.whyClosed}</p>
          ) : null}
        </TabsPanel>
      </Tabs>
      <EffectivePolicyCard
        effective={props.effective}
        problem={props.effectiveProblem}
        retry={gov.problem || props.gone ? null : gov.refreshPage}
      />
    </div>
  );
}
