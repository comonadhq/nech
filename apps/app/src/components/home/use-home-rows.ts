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
  readonly takeNewOrder: () => void;
  readonly dropRow: (id: string) => void;
}

export function useHomeRows({
  latest,
  isComplete,
  viewKey,
  openId,
}: {
  readonly latest: readonly HomeRow[] | undefined;
  readonly isComplete: boolean;
  readonly viewKey: string;
  readonly openId: string | null;
}): HomeRows {
  const [held, changeHeld] = useStateForKey<readonly HomeSection[] | null>(
    viewKey,
    null,
  );
  const [kept, setKept] = React.useState<HomeRow | null>(null);
  const [keptView, setKeptView] = React.useState(viewKey);
  if (keptView !== viewKey) {
    setKeptView(viewKey);
    setKept(latest?.find((row) => row.id === kept?.id) ?? null);
  }
  const shown = React.useMemo(
    () =>
      held === null
        ? { sections: groupRows(latest ?? []), hasNewOrder: false, newNeeds: 0 }
        : holdRowOrder(held, latest ?? [], isComplete),
    [held, latest, isComplete],
  );
  const rows = shown.sections.flatMap((section) => section.rows);
  const live = latest?.find((row) => row.id === openId);
  if (live !== undefined && live !== kept) setKept(live);
  if (openId === null && kept !== null) setKept(null);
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

  return {
    ...shown,
    rows,
    active,
    isActiveListed: listed !== undefined,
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
