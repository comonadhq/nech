"use client";

import { createSerializer, parseAsString, useQueryStates } from "nuqs";
import * as React from "react";
import {
  goToWorkPlace,
  keepFiltersFor,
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
  const latest = React.useRef(address);
  React.useLayoutEffect(() => {
    latest.current = address;
  });
  const change = (next: (now: WorkAddress) => WorkAddress) =>
    void setUrl((now) => writeWorkAddress(next(readWorkAddress(now))));
  const openKey = nameWorkPlace(address);
  const history = useOpenItemHistory<WorkPlace>({
    openKey,
    readKey: (search) =>
      nameWorkPlace(readWorkAddress(Object.fromEntries(search))),
    addressOf: (base, place) =>
      serializeWork(
        base,
        writeWorkAddress(goToWorkPlace(latest.current, place ?? LIST)),
      ),
    write: (place) => change((now) => goToWorkPlace(now, place ?? LIST)),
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
    hrefOf: (place: WorkPlace) =>
      serializeWork(writeWorkAddress(goToWorkPlace(address, place))),
    changeView: (next: WorkAddress["view"]) => {
      history.forgetEntry();
      change((now) => ({
        ...now,
        ...LIST,
        ...keepFiltersFor(next, now),
        view: next,
      }));
    },
    changeFilters: (next: Partial<WorkFilters>) => {
      history.forgetEntry();
      change((now) => ({ ...now, ...next }));
    },
    clearFilters: () => {
      history.forgetEntry();
      change((now) => ({ ...now, ...NO_WORK_FILTERS }));
    },
    open: history.open,
    moveOpenTo: history.moveTo,
    goToList: history.goToList,
  };
}

function buildViewKey(filters: WorkFilters): string {
  return Object.values(filters).join();
}
