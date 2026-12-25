"use client";

import * as React from "react";
import {
  groupRows,
  holdRowOrder,
  type HeldRows,
  type HomeRow,
  type HomeSection,
} from "../../lib/agent-reports-model";
import { useStateForKey } from "./use-state-for-key";

export interface HomeRows extends HeldRows {
  readonly rows: readonly HomeRow[];
  readonly active: HomeRow | undefined;
  readonly isActiveListed: boolean;
  readonly carried: "no" | "stale" | "missing" | "gone";
  readonly takeNewOrder: () => void;
  readonly dropRow: (id: string) => void;
}

export function useHomeRows({
  latest,
  readAtMs,
  isLost,
  isComplete,
  viewKey,
  openId,
}: {
  readonly latest: readonly HomeRow[] | undefined;
  readonly readAtMs: number;
  readonly isLost: boolean;
  readonly isComplete: boolean;
  readonly viewKey: string;
  readonly openId: string | null;
}): HomeRows {
  const [held, changeHeld] = useStateForKey<readonly HomeSection[] | null>(
    viewKey,
    null,
  );
  const [kept, setKept] = React.useState<HomeRow | null>(null);
  const [lastView, setLastView] = React.useState(viewKey);
  const [carried, setCarried] = React.useState<{
    readonly id: string;
    readonly cachedAtMs: number;
  } | null>(null);
  if (lastView !== viewKey) {
    setLastView(viewKey);
    setCarried(
      openId !== null && kept?.id === openId
        ? { id: openId, cachedAtMs: readAtMs }
        : null,
    );
  }
  const shown = React.useMemo(
    () =>
      held === null || latest === undefined
        ? { sections: groupRows(latest ?? []), hasNewOrder: false, newNeeds: 0 }
        : holdRowOrder(held, latest, isComplete),
    [held, latest, isComplete],
  );
  const rows = shown.sections.flatMap((section) => section.rows);
  const live = latest?.find((row) => row.id === openId);
  if (live !== undefined && live !== kept) setKept(live);
  if ((openId === null || isLost) && kept !== null) setKept(null);
  if (carried !== null && (carried.id !== openId || live !== undefined))
    setCarried(null);
  const listed = rows.find((row) => row.id === openId);
  const active =
    listed ?? (kept !== null && kept.id === openId ? kept : undefined);

  const hasNoOrderYet = openId !== null && held === null;
  const lacksOpenRow =
    openId !== null &&
    held !== null &&
    active === undefined &&
    latest?.length !== rows.length;
  if (latest !== undefined && (hasNoOrderYet || lacksOpenRow))
    changeHeld(() => groupRows(latest));
  if (openId === null && held !== null) changeHeld(() => null);

  function resolveCarried(): HomeRows["carried"] {
    if (carried === null || live !== undefined) return "no";
    if (latest === undefined || readAtMs === carried.cachedAtMs) return "stale";
    return isComplete ? "gone" : "missing";
  }

  return {
    ...shown,
    rows,
    active,
    isActiveListed: listed !== undefined,
    carried: resolveCarried(),
    takeNewOrder: () => changeHeld(() => null),
    dropRow: (id) =>
      changeHeld(
        (sections) =>
          sections?.map((section) => ({
            ...section,
            rows: section.rows.filter((row) => row.id !== id),
          })) ?? null,
      ),
  };
}
