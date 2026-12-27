import type { ChosenFile } from "./chosen-files";

export interface Draft {
  readonly text: string;
  readonly artefactVersionIds: readonly string[];
  readonly files: readonly ChosenFile[];
  readonly missingFiles: readonly string[];
  readonly leftOutCount: number;
  readonly isAlsoForChannel: boolean;
  readonly messageKey: string | null;
}

export interface DraftPlace {
  readonly field: Draft;
  readonly older: readonly Draft[];
}

export interface Drafts {
  readonly get: (place: string) => DraftPlace;
  readonly list: () => readonly (readonly [string, DraftPlace])[];
  readonly change: (place: string, change: Partial<Draft>) => void;
  readonly writeEarly: (place: string, text: string) => void;
  readonly bringBack: (place: string) => void;
  readonly deleteOlder: (place: string) => void;
  readonly restore: (place: string, kept: readonly Draft[]) => void;
  readonly clear: () => void;
}

export const EMPTY_DRAFT: Draft = {
  text: "",
  artefactVersionIds: [],
  files: [],
  missingFiles: [],
  leftOutCount: 0,
  isAlsoForChannel: false,
  messageKey: null,
};
const EMPTY_PLACE: DraftPlace = { field: EMPTY_DRAFT, older: [] };

export function isEmptyDraft(draft: Draft): boolean {
  return (
    draft.text === "" &&
    draft.artefactVersionIds.length === 0 &&
    draft.files.length === 0 &&
    draft.missingFiles.length === 0
  );
}

function settle(draft: Draft, newKey: () => string): Draft {
  const missingFiles = draft.missingFiles.filter(
    (missing) => !draft.files.some(({ name }) => name === missing),
  );
  const next = { ...draft, missingFiles };
  return {
    ...next,
    messageKey: isEmptyDraft(next) ? null : (draft.messageKey ?? newKey()),
  };
}

export function createDrafts(newKey: () => string): Drafts {
  let places: ReadonlyMap<string, DraftPlace> = new Map();
  const get = (place: string): DraftPlace => places.get(place) ?? EMPTY_PLACE;
  const put = (place: string, next: DraftPlace): void => {
    places = new Map(places).set(place, next);
  };

  return {
    get,
    list: () => [...places],
    change: (place, change) => {
      const { field, older } = get(place);
      put(place, { field: settle({ ...field, ...change }, newKey), older });
    },
    writeEarly: (place, text) => {
      const { field, older } = get(place);
      put(place, {
        field: settle({ ...EMPTY_DRAFT, text }, newKey),
        older: isEmptyDraft(field) ? older : [field, ...older],
      });
    },
    bringBack: (place) => {
      const {
        field,
        older: [first, ...rest],
      } = get(place);
      if (first === undefined) return;
      put(place, {
        field: first,
        older: isEmptyDraft(field) ? rest : [...rest, field],
      });
    },
    deleteOlder: (place) => {
      const { field, older } = get(place);
      put(place, { field, older: older.slice(1) });
    },
    restore: (place, kept) => {
      const { field, older } = get(place);
      const [first, ...rest] = [...kept, ...older];
      if (first === undefined) return;
      put(
        place,
        isEmptyDraft(field)
          ? { field: first, older: rest }
          : { field, older: [first, ...rest] },
      );
    },
    clear: () => {
      places = new Map();
    },
  };
}
