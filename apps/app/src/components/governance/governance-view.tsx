"use client";

import {
  Alert,
  AlertDescription,
  Tabs,
  TabsList,
  TabsPanel,
  TabsTab,
} from "@nech/ui";
import type * as React from "react";
import { EffectivePolicyCard } from "./effective-policy-card";
import { GovernanceScopeControls } from "./governance-scope-controls";
import { GOVERNANCE_SCOPES } from "./governance-view-model";
import { PolicyEditorCard } from "./policy-editor-card";
import {
  useGovernanceData,
  type GovernanceClientProps,
} from "./use-governance-data";

export function GovernanceClient(
  props: GovernanceClientProps,
): React.JSX.Element {
  const gov = useGovernanceData(props);

  return (
    <section className="mx-auto w-full max-w-4xl space-y-5 overflow-y-auto p-4 sm:p-6 text-ink">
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
          {gov.notice ? (
            <Alert>
              <AlertDescription>{gov.notice}</AlertDescription>
            </Alert>
          ) : null}
          {gov.canEdit ? (
            <PolicyEditorCard
              version={gov.row?.version ?? 0}
              state={gov.state}
              setDraft={gov.setDraft}
              busy={gov.busy}
              guard={gov.guard}
              onEdit={gov.edit}
              onUpdateRules={gov.updateRules}
              onSave={gov.save}
              onReloadConflict={gov.reloadConflict}
              onDiscard={gov.discard}
            />
          ) : gov.editors !== null ? (
            <p className="text-sm text-ink-muted">{gov.editors}</p>
          ) : null}
        </TabsPanel>
      </Tabs>
      <EffectivePolicyCard effective={props.effective} />
    </section>
  );
}
