"use client";

import { Badge, Button, ListGroup, ListPage } from "@nech/ui";
import { ChevronRight } from "lucide-react";
import * as React from "react";
import {
  formatRuleSentence,
  VISIBLE_RULE_IDS,
  type SettingsRulePane,
} from "../../lib/rules-for-ai-model";
import { FramePageBar } from "../chrome/frame-page-bar";
import { Choice, useWorkspaceChrome } from "../workspace-chrome";
import { chatChoices, ScopeControls } from "./governance-scope-controls";
import { nameTarget } from "./governance-view-model";
import { EffectivePolicyCard, Sentence } from "./effective-policy-card";
import { PolicyEditorCard, Retry } from "./policy-editor-card";
import { RuleQuestion } from "./rule-dialogs";
import {
  PersonalSettings,
  rowClass,
  SettingsLink,
  WorkspaceSettings,
} from "./settings-groups";
import {
  useGovernanceData,
  type GovernanceClientProps,
} from "./use-governance-data";
import { useRulePane, type RulePaneNav } from "./use-rule-pane";

function Row({
  id,
  nav,
  changed,
  children,
}: {
  readonly id: SettingsRulePane;
  readonly nav: RulePaneNav;
  readonly changed?: boolean;
  readonly children: React.ReactNode;
}) {
  return (
    <Button
      ref={(node) => {
        if (node) nav.rows.current.set(id, node);
        else nav.rows.current.delete(id);
      }}
      variant="ghost"
      className={rowClass}
      data-testid={"rule-" + id}
      aria-expanded={nav.open === id}
      onClick={() => nav.choose(id)}
    >
      <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 py-1">
        {children}
        {changed ? <Badge tone="warning">Unsaved changes</Badge> : null}
      </span>
      <ChevronRight
        aria-hidden="true"
        className="size-4 shrink-0 text-ink-muted"
      />
    </Button>
  );
}

export function GovernanceClient(
  props: GovernanceClientProps,
): React.JSX.Element {
  const chrome = useWorkspaceChrome();
  const workspace =
    chrome.status === "ready" ? chrome.workspace.name : props.workspaceSlug;
  const viewer = chrome.status === "ready" ? chrome.viewer.participantId : "";
  const gov = useGovernanceData(props);
  const nav = useRulePane(props, gov);
  const rules = React.useRef<HTMLParagraphElement>(null);
  const jumpToRules = new URLSearchParams(props.query).get("open") === "rules";
  React.useLayoutEffect(() => {
    if (jumpToRules) rules.current?.scrollIntoView({ block: "start" });
  }, [jumpToRules]);
  const { scope, target, readable, whyClosed, form } = gov;
  const name = target ? nameTarget(target, workspace, props) : "";
  const people =
    scope === "workspace" ||
    scope === "channel" ||
    (target?.scope === "participant" &&
      props.participants.find((p) => p.participantId === target.participantId)
        ?.kind === "human");
  const chats = chatChoices(props, viewer);
  const chat =
    chats.find((c) => c.id === props.conversationId)?.label ?? "this chat";
  const title = "What applies to me in " + chat;
  const previewProblem = props.effectiveProblem ? (
    <Retry message={props.effectiveProblem} onRetry={gov.refreshPage} />
  ) : null;
  const canPreview = scope === "workspace" || scope === "participant";
  const pane =
    nav.open === "effective" ? (
      <EffectivePolicyCard
        title={title}
        chat={chat}
        effective={props.effective}
        problem={previewProblem}
        close={nav.close}
      />
    ) : nav.open ? (
      <PolicyEditorCard
        key={nav.open}
        gov={gov}
        field={nav.open}
        name={name}
        people={people}
        close={nav.close}
      />
    ) : null;
  return (
    <ListPage
      bar={<FramePageBar title="Settings" hasSearch actions={null} />}
      pane={pane}
    >
      <PersonalSettings base={"/w/" + props.workspaceSlug} />
      <p
        ref={rules}
        className="border-t border-edge px-4 pt-3 text-sm font-semibold [overflow-wrap:anywhere]"
      >
        {workspace}
      </p>
      <ListGroup title="Rules for AI">
        <li>
          <ScopeControls {...{ gov, nav, props, viewer }} />
          {target ? (
            <h3 className="px-4 py-2 text-sm [overflow-wrap:anywhere]">
              Rules for <strong>{name}</strong>
            </h3>
          ) : null}
          {nav.loading ? (
            <p aria-live="polite" className="px-4">
              Loading rules
            </p>
          ) : null}
          {!pane && whyClosed ? (
            <p aria-live="polite" className="px-4 py-2 text-sm">
              {whyClosed}
            </p>
          ) : null}
          {!pane && gov.problem ? (
            <Retry message={gov.problem} onRetry={gov.retry} />
          ) : null}
        </li>
        {readable || gov.changed
          ? VISIBLE_RULE_IDS.filter((id) => readable || id === gov.field).map(
              (id) => (
                <li key={id}>
                  <Row
                    id={id}
                    nav={nav}
                    changed={gov.changed && gov.field === id}
                  >
                    <Sentence value={formatRuleSentence(id, form, scope)} />
                    {id === "paused" && people && form.rules.paused ? (
                      <span>
                        You will miss email and Telegram notices during the
                        hold.
                      </span>
                    ) : null}
                  </Row>
                </li>
              ),
            )
          : null}
        <SettingsLink href={`/w/${props.workspaceSlug}/connections?tab=held`}>
          Waiting to send
        </SettingsLink>
        {canPreview || readable ? (
          <li className="border-t border-edge py-2">
            {canPreview && chats.length ? (
              <div className="max-w-md px-4">
                <Choice
                  label="Preview chat"
                  value={props.conversationId ?? ""}
                  disabled={nav.busy}
                  options={chats}
                  onChange={(conversationId) =>
                    nav.navigate(
                      {
                        scope,
                        conversationId,
                        participantId:
                          target?.scope === "participant"
                            ? target.participantId
                            : null,
                      },
                      true,
                    )
                  }
                />
              </div>
            ) : null}
            {props.conversationId ? (
              <Row id="effective" nav={nav}>
                <strong>{title}</strong>
              </Row>
            ) : (
              <p className="px-4 text-sm">
                Join a chat to see your combined rules.
              </p>
            )}
            {nav.open !== "effective" ? previewProblem : null}
          </li>
        ) : null}
      </ListGroup>
      <WorkspaceSettings {...props} />
      {nav.pending ? (
        <RuleQuestion onCancel={nav.stay} onConfirm={nav.leave} />
      ) : null}
    </ListPage>
  );
}
