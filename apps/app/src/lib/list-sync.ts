export interface LatestRequestTicket {
  readonly signal: AbortSignal;
  readonly isLatest: () => boolean;
}

export interface LatestRequestGuard {
  readonly begin: () => LatestRequestTicket;
  readonly cancel: () => void;
}

export function createLatestRequestGuard(): LatestRequestGuard {
  let current: AbortController | null = null;
  return {
    begin: () => {
      const previous = current;
      const controller = new AbortController();
      current = controller;
      previous?.abort();
      return {
        signal: controller.signal,
        isLatest: () => current === controller,
      };
    },
    cancel: () => {
      const previous = current;
      current = null;
      previous?.abort();
    },
  };
}

export interface BoundListCursor {
  readonly filterKey: string;
  readonly cursor: string;
}

export type MaybeCursor = string | null;

export function bindCursor(
  filterKey: string,
  cursor: MaybeCursor,
): BoundListCursor | null {
  return cursor === null ? null : { filterKey, cursor };
}

export function resolveCursorForFilter(
  bound: BoundListCursor | null,
  filterKey: string,
): MaybeCursor {
  return bound?.filterKey === filterKey ? bound.cursor : null;
}

export function mergePaginatedItems<T>(
  existing: readonly T[],
  incoming: readonly T[],
  getKey: (item: T) => string,
): readonly T[] {
  if (incoming.length === 0) return existing;
  const rows = new Map<string, T>();
  for (const item of existing) rows.set(getKey(item), item);
  for (const item of incoming) rows.set(getKey(item), item);
  return Array.from(rows.values());
}

export function createSelectionDetailGuard(initialSelectedId: string | null) {
  const guard = createLatestRequestGuard();
  let selectedId = initialSelectedId;
  return {
    select: (id: string | null) => {
      selectedId = id;
      guard.cancel();
    },
    currentId: () => selectedId,
    beginFor: (id: string) => (selectedId === id ? guard.begin() : null),
    matchesSelection: (id: string) => selectedId === id,
    cancel: guard.cancel,
  };
}

export function resolveActiveDetail<T>(
  detail: T | null,
  selectedId: string | null,
  readId: (value: T) => string,
): T | null {
  if (detail === null || selectedId === null) return null;
  return readId(detail) === selectedId ? detail : null;
}

export function createFilterListGuard<F>(
  initialFilter: F,
  serializeFilter: (filter: F) => string,
) {
  const guard = createLatestRequestGuard();
  let current = initialFilter;
  let currentKey = serializeFilter(initialFilter);
  return {
    setFilter: (next: F) => {
      current = next;
      currentKey = serializeFilter(next);
      guard.cancel();
    },
    currentFilter: () => current,
    currentKey: () => currentKey,
    beginFor: (filter: F) => {
      const filterKey = serializeFilter(filter);
      return filterKey === currentKey ? { ...guard.begin(), filterKey } : null;
    },
    cancel: guard.cancel,
  };
}

export function pinFirstSelection(
  selected: string | null,
  firstRowId: string | undefined,
): string | null {
  if (selected !== null) return selected;
  return firstRowId ?? null;
}

export interface FeedHistoryState<T> {
  readonly conversationId: string;
  readonly items: readonly T[];
  readonly nextCursor: BoundListCursor | null;
  readonly pagesLoaded: number;
}

export function emptyFeedHistory<T>(conversationId = ""): FeedHistoryState<T> {
  return {
    conversationId,
    items: [],
    nextCursor: null,
    pagesLoaded: 0,
  };
}

export function resolveFeedHistoryCursor<T>(
  history: FeedHistoryState<T>,
  conversationId: string,
  headNextBeforeSequence: MaybeCursor,
): MaybeCursor {
  if (history.conversationId === conversationId && history.pagesLoaded > 0) {
    return resolveCursorForFilter(history.nextCursor, conversationId);
  }
  return headNextBeforeSequence;
}

export async function reloadFeedHistoryPages<T>(options: {
  readonly conversationId: string;
  readonly headNextBeforeSequence: MaybeCursor;
  readonly pagesLoaded: number;
  readonly fetchPage: (beforeSequence: string) => Promise<
    | {
        readonly ok: true;
        readonly messages: readonly T[];
        readonly nextBeforeSequence: MaybeCursor;
      }
    | { readonly ok: false; readonly error: string }
  >;
  readonly getKey: (item: T) => string;
}): Promise<
  | { readonly ok: true; readonly history: FeedHistoryState<T> }
  | { readonly ok: false; readonly error: string }
> {
  const {
    conversationId,
    headNextBeforeSequence,
    pagesLoaded,
    fetchPage,
    getKey,
  } = options;
  if (pagesLoaded <= 0 || headNextBeforeSequence === null) {
    return {
      ok: true,
      history: {
        conversationId,
        items: [],
        nextCursor: null,
        pagesLoaded: 0,
      },
    };
  }
  let cursor: MaybeCursor = headNextBeforeSequence;
  let merged: readonly T[] = [];
  let loaded = 0;
  for (let page = 0; page < pagesLoaded && cursor !== null; page += 1) {
    const result = await fetchPage(cursor);
    if (!result.ok) return result;
    merged = mergePaginatedItems(result.messages, merged, getKey);
    loaded += 1;
    if (result.nextBeforeSequence === cursor) {
      cursor = null;
      break;
    }
    cursor = result.nextBeforeSequence;
  }
  return {
    ok: true,
    history: {
      conversationId,
      items: merged,
      nextCursor: bindCursor(conversationId, cursor),
      pagesLoaded: loaded,
    },
  };
}
