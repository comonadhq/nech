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
import { useOpenItemHistory } from "../list-page/use-open-item-history";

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
  const latest = React.useRef(url);
  React.useLayoutEffect(() => {
    latest.current = url;
  });
  const history = useOpenItemHistory<string>({
    openKey: openId,
    readKey: (search) => parseReportId(search.get("report") ?? ""),
    addressOf: (base, id) =>
      serializeHome(base, { ...latest.current, report: id }),
    write: (id) => void setUrl({ report: id }),
  });

  return {
    filters,
    hasFilter:
      filters.ai !== null ||
      filters.conversation !== null ||
      filters.stage !== null,
    viewKey: [url.whose, url.ai, url.in, url.stage].join(),
    openId,
    isClosing: history.isClosing,
    hrefOf: (id) => serializeHome({ ...url, report: id }),
    changeFilters: ({ conversation, ...others }) => {
      history.forgetEntry();
      void setUrl({
        ...others,
        ...(conversation === undefined ? {} : { in: conversation }),
      });
    },
    dropOpenRow: () => void setUrl({ report: null }),
    lookInAll: () =>
      void setUrl({ whose: "all", ai: null, in: null, stage: null }),
    open: history.open,
    moveOpenTo: history.moveTo,
    goToList: history.goToList,
  };
}
