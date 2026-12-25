"use client";

import { createSerializer, parseAsString, useQueryStates } from "nuqs";
import {
  NO_WORK_FILTERS,
  readWorkAddress,
  writeWorkAddress,
  type WorkAddress,
  type WorkFilters,
} from "../../lib/work-address";
import { useOpenItemHistory } from "../list-page/use-open-item-history";

const WORK_PARAMS = {
  view: parseAsString,
  requestId: parseAsString,
  handoffId: parseAsString,
  in: parseAsString,
  holder: parseAsString,
  from: parseAsString,
  state: parseAsString,
  kind: parseAsString,
  show: parseAsString,
  who: parseAsString,
};
const serializeWork = createSerializer(WORK_PARAMS);

type OpenItem = NonNullable<WorkAddress["open"]>;

export function useWorkAddress() {
  const [url, setUrl] = useQueryStates(WORK_PARAMS, { history: "replace" });
  const address = readWorkAddress(url);
  const { view, open, ...filters } = address;
  const write = (next: Partial<WorkAddress>) =>
    writeWorkAddress({ ...address, ...next });
  const history = useOpenItemHistory<OpenItem>({
    openKey: open?.itemId ?? null,
    addressOf: (base, item) => serializeWork(base, write({ open: item })),
    write: (item) => void setUrl(write({ open: item })),
  });
  return {
    view,
    filters,
    hasFilter: Object.values(filters).some((value) => value !== null),
    viewKey: buildViewKey(filters),
    openItem: open,
    isClosing: history.isClosing,
    hrefOf: (item: OpenItem) => serializeWork(write({ open: item })),
    changeView: (next: WorkAddress["view"]) => {
      history.forgetEntry();
      void setUrl(write({ view: next, open: null }));
    },
    changeFilters: (next: Partial<WorkFilters>) => {
      history.forgetEntry();
      void setUrl(write(next));
    },
    clearFilters: () => {
      history.forgetEntry();
      void setUrl(write(NO_WORK_FILTERS));
    },
    open: history.open,
    moveOpenTo: (item: OpenItem) => void setUrl(write({ open: item })),
    goToList: history.goToList,
  };
}

function buildViewKey(filters: WorkFilters): string {
  return Object.values(filters).join();
}
