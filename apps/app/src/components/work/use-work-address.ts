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
  new: parseAsString,
  in: parseAsString,
  holder: parseAsString,
  from: parseAsString,
  state: parseAsString,
  kind: parseAsString,
  show: parseAsString,
  who: parseAsString,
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
      void setUrl(write({ ...LIST, view: next }));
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

function buildViewKey(filters: WorkFilters): string {
  return Object.values(filters).join();
}
