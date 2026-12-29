"use client";

import { useRouter } from "next/navigation";
import * as React from "react";
import { hasOpenPopup } from "../../lib/focus-place";
import {
  buildSettingsRulesHref,
  SETTINGS_RULE_PANES,
  type SettingsRulePane,
} from "../../lib/rules-for-ai-model";
import { useBeforeLeaving } from "../chrome/page-leave";
import { useAskBeforeLoss } from "../use-ask-before-loss";
import type {
  GovernanceClientProps,
  GovernanceData,
} from "./use-governance-data";

const readPane = (search: URLSearchParams) =>
  SETTINGS_RULE_PANES.find((id) => id === search.get("rule")) ?? null;

function address(pane: SettingsRulePane | null) {
  const url = new URL(window.location.href);
  if (pane) url.searchParams.set("rule", pane);
  else url.searchParams.delete("rule");
  return url.href;
}

export function useRulePane(props: GovernanceClientProps, gov: GovernanceData) {
  const router = useRouter();
  const [pane, setPane] = React.useState(() =>
    readPane(new URLSearchParams(props.query)),
  );
  const [pending, propose] = React.useState<(() => void) | null>(null);
  const [loading, start] = React.useTransition();
  const previous = React.useRef(pane);
  const ownEntry = React.useRef(false);
  const rows = React.useRef(new Map<SettingsRulePane, HTMLButtonElement>());
  const position = React.useRef<number | null>(null);
  const open =
    gov.readable ||
    gov.state.kind !== "viewing" ||
    (pane === "effective" &&
      props.conversationId &&
      (gov.scope === "workspace" || gov.scope === "participant"))
      ? pane
      : null;
  const busy = gov.busy || loading;
  if (
    open &&
    open !== "effective" &&
    gov.state.kind === "viewing" &&
    gov.canEdit
  )
    gov.begin(open);
  useAskBeforeLoss(() => gov.changed);
  function ask(go: () => void) {
    if (busy) return;
    if (gov.changed) propose(() => go);
    else go();
  }
  useBeforeLeaving(gov.changed ? ask : null);

  function show(next: SettingsRulePane) {
    if (pane === null) {
      const row = rows.current.get(next);
      position.current =
        row?.closest('[data-slot="list-scroller"]')?.scrollTop ?? null;
      window.history.pushState(null, "", address(next));
      ownEntry.current = true;
    } else window.history.replaceState(null, "", address(next));
    setPane(next);
  }
  function choose(next: SettingsRulePane) {
    if (busy) return;
    if (gov.field === next && gov.changed) show(next);
    else
      ask(() => {
        gov.discard();
        show(next);
      });
  }
  function close() {
    if (!pane) return;
    setPane(null);
    if (ownEntry.current) {
      ownEntry.current = false;
      window.history.back();
    } else {
      window.history.replaceState(null, "", address(null));
    }
  }
  React.useLayoutEffect(() => {
    const last = previous.current;
    previous.current = pane;
    if (last && !pane) {
      const row = rows.current.get(last);
      const scroller = row?.closest('[data-slot="list-scroller"]');
      if (scroller && position.current !== null)
        scroller.scrollTop = position.current;
      else row?.scrollIntoView({ block: "nearest" });
      row?.focus({ preventScroll: true });
      position.current = null;
    }
  }, [pane]);
  React.useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        !hasOpenPopup() &&
        !pending
      )
        close();
    };
    const here = address(pane);
    const restore = (event: PopStateEvent) => {
      const current = new URL(location.href);
      const before = new URL(here);
      const next = readPane(current.searchParams);
      for (const url of [current, before]) url.searchParams.delete("rule");
      if (
        gov.changed &&
        (current.href !== before.href || (next && next !== gov.field))
      ) {
        event.stopImmediatePropagation();
        const destination = location.href;
        window.history.pushState(null, "", here);
        propose(() => () => router.push(destination));
        return;
      }
      ownEntry.current = false;
      setPane(next);
    };
    window.addEventListener("keydown", escape);
    window.addEventListener("popstate", restore, true);
    return () => {
      window.removeEventListener("keydown", escape);
      window.removeEventListener("popstate", restore, true);
    };
  });
  function navigate(
    params: Parameters<typeof buildSettingsRulesHref>[1],
    preview = false,
  ) {
    const go = () =>
      start(() =>
        router.push(
          buildSettingsRulesHref(props.workspaceSlug, {
            ...params,
            rule: null,
          }),
          { scroll: false },
        ),
      );
    if (preview) {
      const url = new URL(address(pane));
      if (params?.conversationId)
        url.searchParams.set("conversationId", params.conversationId);
      ownEntry.current = false;
      start(() => router.replace(url.pathname + url.search, { scroll: false }));
    } else ask(go);
  }
  return {
    open,
    rows,
    choose,
    close,
    navigate,
    loading,
    busy,
    pending,
    stay: () => {
      propose(null);
      if (gov.field && gov.field !== pane) show(gov.field);
    },
    leave: () => {
      gov.discard();
      setPane(null);
      propose(null);
      pending?.();
    },
  };
}
export type RulePaneNav = ReturnType<typeof useRulePane>;
