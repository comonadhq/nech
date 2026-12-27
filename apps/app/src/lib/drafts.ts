import { filesToSend, type ChosenFile } from "./chosen-files";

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

export function hasContent(draft: Draft): boolean {
  return (
    draft.text.trim() !== "" ||
    draft.artefactVersionIds.length > 0 ||
    draft.missingFiles.length > 0 ||
    filesToSend(draft.files).length > 0
  );
}

function withoutNewFiles(before: Draft, draft: Draft): readonly string[] {
  const missing = [...draft.missingFiles];
  for (const { id, name } of draft.files) {
    if (before.files.some((file) => file.id === id)) continue;
    const place = missing.indexOf(name);
    if (place >= 0) missing.splice(place, 1);
  }
  return missing;
}

function withKey(draft: Draft, newKey: () => string): Draft {
  return {
    ...draft,
    messageKey: isEmptyDraft(draft) ? null : (draft.messageKey ?? newKey()),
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
      const next = { ...field, ...change };
      put(place, {
        field: withKey(
          { ...next, missingFiles: withoutNewFiles(field, next) },
          newKey,
        ),
        older,
      });
    },
    writeEarly: (place, text) => {
      const { field, older } = get(place);
      put(place, {
        field: withKey({ ...EMPTY_DRAFT, text }, newKey),
        older: hasContent(field) ? [field, ...older] : older,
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
        older: hasContent(field) ? [...rest, field] : rest,
      });
    },
    deleteOlder: (place) => {
      const { field, older } = get(place);
      put(place, { field, older: older.slice(1) });
    },
    restore: (place, kept) => {
      const { field, older } = get(place);
      const [first, ...rest] = [
        ...kept.map((draft) => withKey(draft, newKey)),
        ...older,
      ];
      if (first === undefined) return;
      put(
        place,
        hasContent(field)
          ? { field, older: [first, ...rest] }
          : { field: first, older: rest },
      );
    },
    clear: () => {
      places = new Map();
    },
  };
}
