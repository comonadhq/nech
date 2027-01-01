"use client";

import { createSerializer, parseAsString, useQueryStates } from "nuqs";
import * as React from "react";
import {
  namePeoplePlace,
  NO_PEOPLE_FILTERS,
  readPeopleAddress,
  writePeopleAddress,
  type PeopleAddress,
  type PeopleFilters,
  type PeoplePlace,
} from "../../lib/people-address";
import { useOpenItemHistory } from "../list-page/use-open-item-history";

const PEOPLE_PARAMS = {
  participantId: parseAsString,
  panel: parseAsString,
  show: parseAsString,
  only: parseAsString,
  about: parseAsString,
};
const serializePeople = createSerializer(PEOPLE_PARAMS);

export function usePeopleAddress() {
  const [url, setUrl] = useQueryStates(PEOPLE_PARAMS, { history: "replace" });
  const address = readPeopleAddress(url);
  const { open, ...filters } = address;
  const latest = React.useRef(address);
  React.useLayoutEffect(() => {
    latest.current = address;
  });
  const change = (next: Partial<PeopleAddress>) =>
    void setUrl((now) =>
      writePeopleAddress({ ...readPeopleAddress(now), ...next }),
    );
  const openKey = namePeoplePlace(open);
  const history = useOpenItemHistory<PeoplePlace>({
    openKey,
    readKey: (search) =>
      namePeoplePlace(readPeopleAddress(Object.fromEntries(search)).open),
    addressOf: (base, place) =>
      serializePeople(
        base,
        writePeopleAddress({ ...latest.current, open: place }),
      ),
    write: (place) => change({ open: place }),
  });
  return {
    filters,
    hasFilter:
      filters.show !== null ||
      filters.only !== null ||
      filters.about.trim() !== "",
    viewKey: Object.values(filters).join(" "),
    open: history.isClosing ? null : open,
    openKey,
    isClosing: history.isClosing,
    hrefOf: (place: PeoplePlace) =>
      serializePeople(writePeopleAddress({ ...address, open: place })),
    changeFilters: (next: Partial<PeopleFilters>) => {
      history.forgetEntry();
      change(next);
    },
    clearFilters: () => {
      history.forgetEntry();
      change(NO_PEOPLE_FILTERS);
    },
    openPlace: history.open,
    goToList: history.goToList,
  };
}

export type PeopleAddressState = ReturnType<typeof usePeopleAddress>;
