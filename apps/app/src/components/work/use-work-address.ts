"use client";

import { createSerializer, parseAsString, useQueryStates } from "nuqs";
import {
  nameWorkPlace,
  NO_WORK_FILTERS,
  readWorkAddress,
  writeWorkAddress,
  type WorkAddress,
  type WorkFilters,
  type WorkPlace,
} from "../../lib/work-address";
import { useOpenItemHistory } from "../list-page/use-open-item-history";

const WORK_PARAMS = {
  view: parseAsString,
  requestId: parseAsString,
  handoffId: parseAsString,
  approvalId: parseAsString,
  new: parseAsString,
  in: parseAsString,
  holder: parseAsString,
  from: parseAsString,
  state: parseAsString,
  kind: parseAsString,
  show: parseAsString,
  who: parseAsString,
  answer: parseAsString,
};
const serializeWork = createSerializer(WORK_PARAMS);

const LIST: WorkPlace = { open: null, form: null };

export function useWorkAddress() {
  const [url, setUrl] = useQueryStates(WORK_PARAMS, { history: "replace" });
  const address = readWorkAddress(url);
  const { view, open, form, ...filters } = address;
  const write = (next: Partial<WorkAddress>) =>
    writeWorkAddress({ ...address, ...next });
  const openKey = nameWorkPlace(address);
  const history = useOpenItemHistory<WorkPlace>({
    openKey,
    addressOf: (base, place) => serializeWork(base, write(place ?? LIST)),
    write: (place) => void setUrl(write(place ?? LIST)),
  });
  return {
    view,
    filters,
    hasFilter: Object.values(filters).some((value) => value !== null),
    viewKey: buildViewKey(filters),
    openItem: open,
    form,
    openKey,
    isClosing: history.isClosing,
    hrefOf: (place: WorkPlace) => serializeWork(write(place)),
    changeView: (next: WorkAddress["view"]) => {
      history.forgetEntry();
      void setUrl(write({ ...LIST, ...filtersFor(next, filters), view: next }));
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
    moveOpenTo: (place: WorkPlace) => void setUrl(write(place)),
    goToList: history.goToList,
  };
}

function filtersFor(
  view: WorkAddress["view"],
  { show, who }: WorkFilters,
): Partial<WorkFilters> {
  if (view !== "approvals") return { answer: null, holder: null };
  const isWaiting = show === "waiting";
  return {
    state: null,
    kind: null,
    holder: null,
    show: isWaiting ? show : null,
    who: isWaiting ? who : null,
  };
}

function buildViewKey(filters: WorkFilters): string {
  return Object.values(filters).join();
}
