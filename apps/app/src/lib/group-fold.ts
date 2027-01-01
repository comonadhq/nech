export interface GroupFold {
  readonly openRowId: string | null;
  readonly choices: ReadonlyMap<string, boolean>;
}

export const UNTOUCHED_FOLD: GroupFold = {
  openRowId: null,
  choices: new Map(),
};

export const chooseFold = (
  fold: GroupFold,
  viewKey: string,
  isOpen: boolean,
): GroupFold => ({
  ...fold,
  choices: new Map([...fold.choices, [viewKey, isOpen]]),
});

export function followOpenRow(
  fold: GroupFold,
  viewKey: string,
  openRowId: string | null,
): GroupFold {
  if (fold.openRowId === openRowId) return fold;
  const followed = { ...fold, openRowId };
  return openRowId === null ? followed : chooseFold(followed, viewKey, true);
}

export const isFoldOpen = (
  { choices }: GroupFold,
  viewKey: string,
  hasFilter: boolean,
): boolean => choices.get(viewKey) ?? hasFilter;
