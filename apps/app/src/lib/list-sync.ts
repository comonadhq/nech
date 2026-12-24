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

export function computeThreadRefreshTarget(params: {
  readonly loadedCount: number;
  readonly wasLoadingMore: boolean;
  readonly pendingLoadMoreTarget: number;
  readonly pageSize?: number;
}): number {
  const pageSize = params.pageSize ?? 100;
  const base = Math.max(pageSize, params.loadedCount);
  return Math.max(
    base + (params.wasLoadingMore ? pageSize : 0),
    params.pendingLoadMoreTarget,
  );
}

export function resolvePendingLoadMoreTarget(params: {
  readonly currentTarget: number;
  readonly mergedCount: number;
  readonly hasMore: boolean;
  readonly pageError: string | null;
}): number {
  if (params.pageError !== null) return params.currentTarget;
  if (!params.hasMore || params.mergedCount >= params.currentTarget) {
    return 0;
  }
  return params.currentTarget;
}

export interface ThreadRefreshProgressState {
  readonly pendingLoadMoreTarget: number;
  readonly drainRequestTicket: number;
  readonly drainDoneTicket: number;
}

export function initialThreadRefreshProgress(): ThreadRefreshProgressState {
  return {
    pendingLoadMoreTarget: 0,
    drainRequestTicket: 0,
    drainDoneTicket: 0,
  };
}

export interface ThreadRefreshPlan {
  readonly nextState: ThreadRefreshProgressState;
  readonly targetLoadedCount: number;
  readonly shouldDrainToTail: boolean;
  readonly drainTicket: number;
}

export function planThreadRefreshFetch(
  state: ThreadRefreshProgressState,
  params: {
    readonly loadedCount: number;
    readonly wasLoadingMore: boolean;
    readonly pageSize?: number;
  },
): ThreadRefreshPlan {
  const pageSize = params.pageSize ?? 100;
  const targetLoadedCount = computeThreadRefreshTarget({
    loadedCount: params.loadedCount,
    wasLoadingMore: params.wasLoadingMore,
    pendingLoadMoreTarget: state.pendingLoadMoreTarget,
    pageSize,
  });
  const pendingLoadMoreTarget =
    targetLoadedCount > pageSize &&
    targetLoadedCount > state.pendingLoadMoreTarget
      ? targetLoadedCount
      : state.pendingLoadMoreTarget;
  return {
    nextState:
      pendingLoadMoreTarget === state.pendingLoadMoreTarget
        ? state
        : { ...state, pendingLoadMoreTarget },
    targetLoadedCount,
    shouldDrainToTail: state.drainRequestTicket > state.drainDoneTicket,
    drainTicket: state.drainRequestTicket,
  };
}

export function requestThreadDrain(
  state: ThreadRefreshProgressState,
): ThreadRefreshProgressState {
  return {
    ...state,
    drainRequestTicket: state.drainRequestTicket + 1,
  };
}

export function commitThreadRefreshProgress(
  state: ThreadRefreshProgressState,
  params: {
    readonly activeTick: number;
    readonly completedTick: number;
    readonly isFetching: boolean;
    readonly isError: boolean;
    readonly isPlaceholderData: boolean;
    readonly identityMatches: boolean;
    readonly mergedCount: number;
    readonly hasMore: boolean;
    readonly pageError: string | null;
    readonly fulfilledDrainTicket: number;
  },
): ThreadRefreshProgressState {
  if (
    params.isFetching ||
    params.isError ||
    params.isPlaceholderData ||
    !params.identityMatches ||
    params.completedTick !== params.activeTick
  ) {
    return state;
  }
  const drainDoneTicket =
    params.fulfilledDrainTicket > 0 &&
    params.pageError === null &&
    !params.hasMore &&
    params.fulfilledDrainTicket <= state.drainRequestTicket &&
    params.fulfilledDrainTicket > state.drainDoneTicket
      ? params.fulfilledDrainTicket
      : state.drainDoneTicket;
  const pendingLoadMoreTarget = resolvePendingLoadMoreTarget({
    currentTarget: state.pendingLoadMoreTarget,
    mergedCount: params.mergedCount,
    hasMore: params.hasMore,
    pageError: params.pageError,
  });
  if (
    drainDoneTicket === state.drainDoneTicket &&
    pendingLoadMoreTarget === state.pendingLoadMoreTarget
  ) {
    return state;
  }
  return {
    ...state,
    pendingLoadMoreTarget,
    drainDoneTicket,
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
  readonly anchorHeadCursor: MaybeCursor;
  readonly floorKey?: string | undefined;
}

export function emptyFeedHistory<T>(conversationId = ""): FeedHistoryState<T> {
  return {
    conversationId,
    items: [],
    nextCursor: null,
    pagesLoaded: 0,
    anchorHeadCursor: null,
  };
}

export function needsFeedHistorySync<T>(
  history: FeedHistoryState<T>,
  conversationId: string,
  headNextBeforeSequence: MaybeCursor,
): boolean {
  return (
    Boolean(conversationId) &&
    history.conversationId === conversationId &&
    history.pagesLoaded > 0 &&
    history.anchorHeadCursor !== headNextBeforeSequence
  );
}

export function resolveFeedHistoryCursor<T>(
  history: FeedHistoryState<T>,
  conversationId: string,
  headNextBeforeSequence: MaybeCursor,
): MaybeCursor {
  if (needsFeedHistorySync(history, conversationId, headNextBeforeSequence)) {
    return headNextBeforeSequence;
  }
  if (history.conversationId === conversationId && history.pagesLoaded > 0) {
    return resolveCursorForFilter(history.nextCursor, conversationId);
  }
  return headNextBeforeSequence;
}

export async function reloadFeedHistoryPages<T>(options: {
  readonly conversationId: string;
  readonly headNextBeforeSequence: MaybeCursor;
  readonly pagesLoaded: number;
  readonly floorKeys?: readonly string[] | undefined;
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
    floorKeys = [],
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
        anchorHeadCursor: null,
      },
    };
  }
  let cursor: MaybeCursor = headNextBeforeSequence;
  let merged: readonly T[] = [];
  let loaded = 0;
  const isFloorLoaded = (): boolean =>
    floorKeys.every((key) => merged.some((item) => getKey(item) === key));
  while (cursor !== null && (loaded < pagesLoaded || !isFloorLoaded())) {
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
  const floor = merged.find((item) => floorKeys.includes(getKey(item)));
  return {
    ok: true,
    history: {
      conversationId,
      items: merged,
      nextCursor: bindCursor(conversationId, cursor),
      pagesLoaded: Math.min(loaded, pagesLoaded),
      anchorHeadCursor: headNextBeforeSequence,
      ...(floor !== undefined ? { floorKey: getKey(floor) } : {}),
    },
  };
}

export interface FeedHistoryPageResult<T> {
  readonly ok: true;
  readonly messages: readonly T[];
  readonly nextBeforeSequence: MaybeCursor;
}

export type FetchFeedHistoryPageResult<T> =
  FeedHistoryPageResult<T> | { readonly ok: false; readonly error: string };

export interface FeedHistoryViewState<T> {
  readonly history: FeedHistoryState<T>;
  readonly loading: boolean;
  readonly error: string;
}

export interface FeedHistoryController<T> {
  readonly getState: () => FeedHistoryViewState<T>;
  readonly reset: (conversationId: string) => void;
  readonly cancel: () => void;
  readonly sync: (
    conversationId: string,
    headNextBeforeSequence: MaybeCursor,
    keepFromKey?: string,
  ) => Promise<void>;
  readonly loadOlder: (
    conversationId: string,
    headNextBeforeSequence: MaybeCursor,
  ) => Promise<void>;
}

export function createFeedHistoryController<T>(options: {
  readonly initialConversationId: string;
  readonly fetchPage: (
    conversationId: string,
    beforeSequence: string,
    signal: AbortSignal,
  ) => Promise<FetchFeedHistoryPageResult<T>>;
  readonly getKey: (item: T) => string;
  readonly onChange?: (state: FeedHistoryViewState<T>) => void;
}): FeedHistoryController<T> {
  const guard = createLatestRequestGuard();
  let state: FeedHistoryViewState<T> = {
    history: emptyFeedHistory<T>(options.initialConversationId),
    loading: false,
    error: "",
  };

  function setState(next: FeedHistoryViewState<T>): void {
    state = next;
    options.onChange?.(state);
  }

  return {
    getState: () => state,
    cancel: () => {
      guard.cancel();
      if (state.loading) setState({ ...state, loading: false });
    },
    reset: (conversationId: string) => {
      guard.cancel();
      setState({
        history: emptyFeedHistory<T>(conversationId),
        loading: false,
        error: "",
      });
    },
    sync: async (
      conversationId: string,
      headNextBeforeSequence: MaybeCursor,
      keepFromKey?: string,
    ) => {
      const current = state.history;
      const floorKeys = [current.floorKey, keepFromKey].filter(
        (key) => key !== undefined,
      );
      if (
        !conversationId ||
        current.conversationId !== conversationId ||
        (current.pagesLoaded <= 0 && floorKeys.length === 0)
      ) {
        return;
      }
      const ticket = guard.begin();
      try {
        const synced = await reloadFeedHistoryPages({
          conversationId,
          headNextBeforeSequence,
          pagesLoaded: Math.max(1, current.pagesLoaded),
          floorKeys,
          fetchPage: (beforeSequence) =>
            options.fetchPage(conversationId, beforeSequence, ticket.signal),
          getKey: options.getKey,
        });
        if (!ticket.isLatest()) return;
        if (!synced.ok) {
          setState({ ...state, loading: false, error: synced.error });
          return;
        }
        setState({
          history: synced.history,
          loading: false,
          error: "",
        });
      } finally {
        if (ticket.isLatest() && state.loading) {
          setState({ ...state, loading: false });
        }
      }
    },
    loadOlder: async (
      conversationId: string,
      headNextBeforeSequence: MaybeCursor,
    ) => {
      if (!conversationId) return;
      if (
        needsFeedHistorySync(
          state.history,
          conversationId,
          headNextBeforeSequence,
        )
      ) {
        const targetPages = state.history.pagesLoaded + 1;
        const ticket = guard.begin();
        setState({ ...state, loading: true, error: "" });
        try {
          const synced = await reloadFeedHistoryPages({
            conversationId,
            headNextBeforeSequence,
            pagesLoaded: targetPages,
            floorKeys:
              state.history.floorKey === undefined
                ? []
                : [state.history.floorKey],
            fetchPage: (beforeSequence) =>
              options.fetchPage(conversationId, beforeSequence, ticket.signal),
            getKey: options.getKey,
          });
          if (!ticket.isLatest()) return;
          if (!synced.ok) {
            setState({ ...state, loading: false, error: synced.error });
            return;
          }
          setState({
            history: synced.history,
            loading: false,
            error: "",
          });
        } finally {
          if (ticket.isLatest() && state.loading) {
            setState({ ...state, loading: false });
          }
        }
        return;
      }
      const cursor = resolveFeedHistoryCursor(
        state.history,
        conversationId,
        headNextBeforeSequence,
      );
      if (!cursor) return;
      const ticket = guard.begin();
      setState({ ...state, loading: true, error: "" });
      try {
        const page = await options.fetchPage(
          conversationId,
          cursor,
          ticket.signal,
        );
        if (!ticket.isLatest()) return;
        if (!page.ok) {
          setState({ ...state, loading: false, error: page.error });
          return;
        }
        const oldest = page.messages[0];
        const priorItems =
          state.history.conversationId === conversationId
            ? state.history.items
            : [];
        const priorPages =
          state.history.conversationId === conversationId
            ? state.history.pagesLoaded
            : 0;
        const priorAnchor =
          state.history.conversationId === conversationId && priorPages > 0
            ? state.history.anchorHeadCursor
            : headNextBeforeSequence;
        setState({
          history: {
            conversationId,
            items: mergePaginatedItems(
              page.messages,
              priorItems,
              options.getKey,
            ),
            nextCursor: bindCursor(conversationId, page.nextBeforeSequence),
            pagesLoaded: priorPages + 1,
            anchorHeadCursor: priorAnchor,
            ...(oldest !== undefined
              ? { floorKey: options.getKey(oldest) }
              : {}),
          },
          loading: false,
          error: "",
        });
      } finally {
        if (ticket.isLatest() && state.loading) {
          setState({ ...state, loading: false });
        }
      }
    },
  };
}
