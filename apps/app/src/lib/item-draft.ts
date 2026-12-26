import type { ItemAction } from "./item-actions";

export interface UnsentAction {
  readonly action: ItemAction;
  readonly body: Readonly<Record<string, string | number>>;
  readonly key: string;
  readonly version: string;
}

export interface ItemDraft {
  readonly sending: UnsentAction | null;
  readonly unresolved: UnsentAction | null;
  readonly refused: RefusedAction | null;
}

export interface RefusedAction {
  readonly action: ItemAction;
  readonly reason: string;
}
