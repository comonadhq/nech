export interface ItemMemory<Draft> {
  readonly read: (itemId: string) => Draft | undefined;
  readonly entries: () => readonly (readonly [string, Draft])[];
  readonly write: (itemId: string, draft: Draft) => void;
  readonly forget: (itemId: string) => void;
  readonly subscribe: (listener: () => void) => () => void;
}

export function createItemMemory<Draft>(): ItemMemory<Draft> {
  const drafts = new Map<string, Draft>();
  const listeners = new Set<() => void>();
  const tell = () => {
    for (const listener of listeners) listener();
  };
  return {
    read: (itemId) => drafts.get(itemId),
    entries: () => [...drafts],
    write: (itemId, draft) => {
      drafts.set(itemId, draft);
      tell();
    },
    forget: (itemId) => {
      if (drafts.delete(itemId)) tell();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
