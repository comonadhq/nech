"use client";

import { WORKFLOW_STATUS_TAGS } from "@nech/contracts";
import {
  createSerializer,
  parseAsString,
  parseAsStringLiteral,
  useQueryStates,
} from "nuqs";
import * as React from "react";
import {
  parseReportId,
  type ReportFilters,
} from "../../lib/agent-reports-model";

const HOME_PARAMS = {
  whose: parseAsStringLiteral(["mine", "all"]).withDefault("mine"),
  ai: parseAsString.withDefault(""),
  in: parseAsString.withDefault(""),
  stage: parseAsStringLiteral(WORKFLOW_STATUS_TAGS),
  report: parseAsString.withDefault(""),
};
const serializeHome = createSerializer(HOME_PARAMS);

export interface HomeAddress {
  readonly filters: ReportFilters;
  readonly hasFilter: boolean;
  readonly viewKey: string;
  readonly openId: string | null;
  readonly isClosing: boolean;
  readonly hrefOf: (id: string) => string;
  readonly changeFilters: (next: Partial<ReportFilters>) => void;
  readonly lookInAll: () => void;
  readonly open: (id: string) => void;
  readonly moveOpenTo: (id: string) => void;
  readonly dropOpenRow: () => void;
  readonly goToList: () => void;
}

export function useHomeAddress(): HomeAddress {
  const [url, setUrl] = useQueryStates(HOME_PARAMS, { history: "replace" });
  const filters: ReportFilters = {
    whose: url.whose,
    ai: parseReportId(url.ai),
    conversation: parseReportId(url.in),
    stage: url.stage,
  };
  const openId = parseReportId(url.report);
  const [closingId, setClosingId] = React.useState<string | null>(null);
  if (openId === null && closingId !== null) setClosingId(null);

  const hasOwnHistoryEntry = React.useRef(false);
  const isGoingBack = React.useRef(false);
  const latestOpenId = React.useRef(openId);
  React.useLayoutEffect(() => {
    latestOpenId.current = openId;
    isGoingBack.current = false;
    if (openId === null) hasOwnHistoryEntry.current = false;
  }, [openId]);

  return {
    filters,
    hasFilter:
      filters.ai !== null ||
      filters.conversation !== null ||
      filters.stage !== null,
    viewKey: [url.whose, url.ai, url.in, url.stage].join(),
    openId,
    isClosing: openId !== null && openId === closingId,
    hrefOf: (id) => serializeHome({ ...url, report: id }),
    changeFilters: ({ conversation, ...others }) => {
      hasOwnHistoryEntry.current = false;
      void setUrl({
        ...others,
        ...(conversation === undefined ? {} : { in: conversation }),
      });
    },
    dropOpenRow: () => void setUrl({ report: null }),
    lookInAll: () =>
      void setUrl({ whose: "all", ai: null, in: null, stage: null }),
    open: (id) => {
      const next = { ...url, report: id };
      if (openId !== null || hasOwnHistoryEntry.current) {
        void setUrl(next);
        return;
      }
      hasOwnHistoryEntry.current = true;
      const listAddress = serializeHome(window.location.href, {
        ...url,
        report: null,
      });
      window.history.replaceState(null, "", listAddress);
      window.history.pushState(null, "", serializeHome(listAddress, next));
      queueMicrotask(() => void setUrl(next));
    },
    moveOpenTo: (id) => void setUrl({ report: id }),
    goToList: () => {
      setClosingId(latestOpenId.current);
      if (hasOwnHistoryEntry.current) {
        hasOwnHistoryEntry.current = false;
        isGoingBack.current = true;
        window.history.back();
      } else if (!isGoingBack.current) void setUrl({ report: null });
    },
  };
}
