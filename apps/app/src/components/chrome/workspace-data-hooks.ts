"use client";

import * as React from "react";
import { EXPECTED_WORKSPACE_ID_HEADER } from "../../lib/active-workspace";
import { fetchWorkspaceApi } from "../../lib/workspace-fetch";
import { parseFindAgentsResponse } from "../../lib/m5-client-model";
import {
  parseOversightListConversationsResponse,
  type OversightConversationSummary,
} from "../../lib/oversight-model";
import {
  bindCursor,
  createLatestRequestGuard,
  mergePaginatedItems,
  resolveCursorForFilter,
  type BoundListCursor,
} from "../../lib/list-sync";
import {
  isAmbiguousSubmissionStatus,
  resolveSubmissionKey,
  type PendingSubmissionKey,
} from "../../lib/m4-client-model";
import { readApiError, readApiErrorDto, readJsonSafe } from "../../lib/shared";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { useOptionalWorkspaceId } from "../providers";
import { formatDirectMessageLabel } from "./mobile-shell-model";

export { formatDirectMessageLabel };

export async function workspaceRead<T>(
  path: string,
  parse: (raw: unknown) => T | undefined,
  signal: AbortSignal,
  expectedWorkspaceId?: string | undefined,
) {
  try {
    const response = await fetchWorkspaceApi(path, {
      signal,
      cache: "no-store",
      ...(expectedWorkspaceId !== undefined
        ? { headers: { [EXPECTED_WORKSPACE_ID_HEADER]: expectedWorkspaceId } }
        : {}),
    });
    const raw = await readJsonSafe(response);
    if (response.status === 401) window.location.assign("/login");
    if (!response.ok)
      return {
        ok: false,
        status: response.status,
        message:
          response.status === 404
            ? "This item is no longer available."
            : readApiError(raw, "Unable to load this view."),
      } as const;
    const data = parse(raw);
    if (data === undefined)
      return {
        ok: false,
        status: 503,
        message: "Invalid workspace response.",
      } as const;
    return { ok: true, data } as const;
  } catch {
    return {
      ok: false,
      status: 0,
      message: "Network error while loading workspace data.",
    } as const;
  }
}

export interface WorkspaceReadEntry<T> {
  readonly path: string;
  readonly data: T | null;
  readonly error: string;
  readonly status: number;
}

export interface WorkspaceReadState<T> {
  readonly activePath: string | null;
  readonly result: WorkspaceReadEntry<T> | null;
}

export function syncWorkspaceReadPath<T>(
  state: WorkspaceReadState<T>,
  nextPath: string | null,
): WorkspaceReadState<T> {
  if (state.activePath === nextPath) return state;
  return { activePath: nextPath, result: null };
}

export type WorkspaceReadFetchResult<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly status: number; readonly message: string };

export interface WorkspaceReadController<T> {
  readonly getState: () => WorkspaceReadState<T>;
  readonly setPath: (nextPath: string | null) => WorkspaceReadState<T>;
  readonly load: () => Promise<WorkspaceReadFetchResult<T> | undefined>;
  readonly cancel: () => void;
}

export function createWorkspaceReadController<T>(options: {
  readonly initialPath: string | null;
  readonly read: (
    path: string,
    signal: AbortSignal,
  ) => Promise<WorkspaceReadFetchResult<T>>;
  readonly onChange?: (state: WorkspaceReadState<T>) => void;
}): WorkspaceReadController<T> {
  const guard = createLatestRequestGuard();
  let state: WorkspaceReadState<T> = {
    activePath: options.initialPath,
    result: null,
  };
  return {
    getState: () => state,
    cancel: () => guard.cancel(),
    setPath: (nextPath: string | null) => {
      const next = syncWorkspaceReadPath(state, nextPath);
      if (next === state) return state;
      guard.cancel();
      state = next;
      return state;
    },
    load: async () => {
      const targetPath = state.activePath;
      if (!targetPath) return undefined;
      const ticket = guard.begin();
      const result = await options.read(targetPath, ticket.signal);
      if (!ticket.isLatest() || state.activePath !== targetPath) {
        return undefined;
      }
      state = {
        activePath: targetPath,
        result: result.ok
          ? { path: targetPath, data: result.data, error: "", status: 200 }
          : {
              path: targetPath,
              data: null,
              error: result.message,
              status: result.status,
            },
      };
      options.onChange?.(state);
      return result;
    },
  };
}

export function useWorkspaceRead<T>(
  path: string | null,
  parse: (raw: unknown) => T | undefined,
  initial?: T,
) {
  const expectedWorkspaceId = useOptionalWorkspaceId();
  const hasInitial = initial !== undefined;
  const parseRef = React.useRef(parse);
  parseRef.current = parse;
  const expectedRef = React.useRef(expectedWorkspaceId);
  expectedRef.current = expectedWorkspaceId;
  const [state, setState] = React.useState<WorkspaceReadState<T>>({
    activePath: path,
    result: null,
  });
  const [controller] = React.useState(() =>
    createWorkspaceReadController<T>({
      initialPath: path,
      read: (targetPath, signal) =>
        workspaceRead(
          targetPath,
          parseRef.current,
          signal,
          expectedRef.current,
        ),
      onChange: setState,
    }),
  );
  const synced = controller.setPath(path);
  if (synced !== state) {
    setState(synced);
  }
  React.useEffect(() => {
    controller.setPath(path);
    if (!path) {
      controller.cancel();
      return;
    }
    if (!hasInitial) void controller.load();
    return () => controller.cancel();
  }, [controller, path, hasInitial]);
  const current = synced.result?.path === path ? synced.result : null;
  return {
    data: current === null ? (initial ?? null) : current.data,
    error: current?.error ?? "",
    status: current?.status,
    reload: controller.load,
  };
}

interface PageData<T> {
  readonly rows: readonly T[];
  readonly next: string | null;
}

export function useWorkspaceList<T>(
  path: string | null,
  parse: (raw: unknown) => PageData<T> | undefined,
  key: (item: T) => string,
  cursorName = "cursor",
) {
  const expectedWorkspaceId = useOptionalWorkspaceId();
  const [guard] = React.useState(createLatestRequestGuard);
  const [page, setPage] = React.useState<{
    path: string;
    rows: readonly T[];
    cursor: BoundListCursor | null;
  } | null>(null);
  const [error, setError] = React.useState("");
  const [loading, setLoading] = React.useState(false);
  const latest = React.useRef({
    path,
    parse,
    key,
    cursorName,
    expectedWorkspaceId,
  });
  latest.current = { path, parse, key, cursorName, expectedWorkspaceId };
  const load = React.useCallback(
    async (cursor: string | null = null) => {
      const targetPath = latest.current.path;
      if (!targetPath) return;
      const ticket = guard.begin();
      setLoading(true);
      setError("");
      const url =
        cursor === null
          ? targetPath
          : targetPath +
            (targetPath.includes("?") ? "&" : "?") +
            latest.current.cursorName +
            "=" +
            encodeURIComponent(cursor);
      const result = await workspaceRead(
        url,
        latest.current.parse,
        ticket.signal,
        latest.current.expectedWorkspaceId,
      );
      if (!ticket.isLatest() || latest.current.path !== targetPath) return;
      setLoading(false);
      if (!result.ok) {
        setError(result.message);
        if (result.status === 404) setPage(null);
        return;
      }
      setPage((previous) => ({
        path: targetPath,
        rows: mergePaginatedItems(
          cursor && previous?.path === targetPath ? previous.rows : [],
          result.data.rows,
          latest.current.key,
        ),
        cursor: bindCursor(targetPath, result.data.next),
      }));
    },
    [guard],
  );
  React.useEffect(() => {
    setPage(null);
    setError("");
    setLoading(false);
    if (!path) {
      guard.cancel();
      return;
    }
    void load();
    return guard.cancel;
  }, [path, cursorName, load, guard]);
  const cursor =
    path && page ? resolveCursorForFilter(page.cursor, path) : null;
  return {
    rows: page?.path === path ? page.rows : [],
    reload: () => load(),
    more: cursor ? () => load(cursor) : null,
    error,
    loading,
  };
}

export type WorkspaceWriteMode = "key" | "plain" | "patch" | "delete";

export interface WorkspaceWriteState {
  readonly begin: (
    path: string,
    body: object,
    mode: WorkspaceWriteMode,
    key?: string,
  ) => PendingSubmissionKey | null;
  readonly finish: (
    mode: WorkspaceWriteMode,
    status: number | null,
    parsedOk: boolean,
  ) => void;
  readonly current: () => PendingSubmissionKey | null;
}

export function createWorkspaceWriteState(): WorkspaceWriteState {
  let pending: PendingSubmissionKey | null = null;
  return {
    begin: (path, body, mode, key) => {
      if (mode !== "key") return null;
      const submission = resolveSubmissionKey(
        pending,
        JSON.stringify({ path, body }),
        () => key ?? crypto.randomUUID(),
      );
      pending = submission;
      return submission;
    },
    finish: (mode, status, parsedOk) => {
      if (mode !== "key") return;
      if (
        parsedOk ||
        (status !== null && !isAmbiguousSubmissionStatus(status))
      ) {
        pending = null;
      }
    },
    current: () => pending,
  };
}

type WorkspaceWriteArgs<T> =
  | [
      body: object,
      parse: (raw: unknown) => T | undefined,
      mode?: Exclude<WorkspaceWriteMode, "delete">,
      key?: string,
    ]
  | [
      query: Readonly<Record<string, string | undefined>>,
      parse: (raw: unknown) => T | undefined,
      mode: "delete",
      key?: never,
    ];

export async function sendWorkspaceWrite<T>(
  tracker: WorkspaceWriteState,
  setError: (message: string) => void,
  path: string,
  ...args: WorkspaceWriteArgs<T>
) {
  return sendWorkspaceWriteWithIdentity<T>(
    tracker,
    setError,
    undefined,
    path,
    ...args,
  );
}

async function sendWorkspaceWriteWithIdentity<T>(
  tracker: WorkspaceWriteState,
  setError: (message: string) => void,
  expectedWorkspaceId: string | undefined,
  path: string,
  ...args: WorkspaceWriteArgs<T>
) {
  const [body, parse, requestedMode, key] = args;
  const mode = requestedMode ?? "key";
  const submission = tracker.begin(path, body, mode, key);
  const identityHeaders: Record<string, string> =
    expectedWorkspaceId !== undefined
      ? { [EXPECTED_WORKSPACE_ID_HEADER]: expectedWorkspaceId }
      : {};
  try {
    let response: Response;
    if (requestedMode === "delete") {
      const query = new URLSearchParams();
      for (const [name, value] of Object.entries(body)) {
        if (value !== undefined) query.set(name, value);
      }
      const search = query.toString();
      response = await fetchWorkspaceApi(path + (search ? "?" + search : ""), {
        method: "DELETE",
        ...(expectedWorkspaceId !== undefined
          ? { headers: identityHeaders }
          : {}),
      });
    } else {
      response = await fetchWorkspaceApi(path, {
        method: mode === "patch" ? "PATCH" : "POST",
        headers: {
          "content-type": "application/json",
          ...identityHeaders,
        },
        body: JSON.stringify(
          submission ? { ...body, idempotencyKey: submission.key } : body,
        ),
      });
    }
    const raw = await readJsonSafe(response);
    if (response.status === 401) window.location.assign("/login");
    if (!response.ok) {
      tracker.finish(mode, response.status, false);
      const failure = readApiErrorDto(raw);
      setError(failure?.message ?? "Unable to save changes.");
      return { ok: false, status: response.status, failure } as const;
    }
    const data = parse(raw);
    if (data === undefined) {
      tracker.finish(mode, null, false);
      setError("Invalid workspace receipt.");
      return;
    }
    tracker.finish(mode, response.status, true);
    return { ok: true, data } as const;
  } catch {
    tracker.finish(mode, null, false);
    setError("Network error. Check your connection and try again.");
    return;
  }
}

export function useWorkspaceWrite() {
  const expectedWorkspaceId = useOptionalWorkspaceId();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const [tracker] = React.useState(createWorkspaceWriteState);
  const saving = React.useRef(false);
  async function send<T>(path: string, ...args: WorkspaceWriteArgs<T>) {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    setError("");
    try {
      return await sendWorkspaceWriteWithIdentity<T>(
        tracker,
        setError,
        expectedWorkspaceId,
        path,
        ...args,
      );
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }
  return { send, busy, error, setError };
}

export async function fetchOversightSidebarData(params: {
  readonly workspaceSlug: string;
  readonly workspaceId: string;
  readonly viewerParticipantId: string;
  readonly signal: AbortSignal;
}): Promise<{
  readonly hasOwnedAgents: boolean;
  readonly conversations: readonly OversightConversationSummary[];
}> {
  const encoded = encodeURIComponent(params.workspaceSlug);
  const headers = { [EXPECTED_WORKSPACE_ID_HEADER]: params.workspaceId };
  const [agentsRes, convsRes] = await Promise.all([
    fetchWorkspaceApi(
      `/api/workspaces/${encoded}/participants?kinds=agent,service&limit=50`,
      { signal: params.signal, cache: "no-store", headers },
    ),
    fetchWorkspaceApi(
      `/api/workspaces/${encoded}/oversight/conversations?includeMemberConversations=false&limit=50`,
      { signal: params.signal, cache: "no-store", headers },
    ),
  ]);
  if (!agentsRes.ok || !convsRes.ok) {
    throw new Error("Unable to refresh oversight sidebar");
  }
  const agentsParsed = parseFindAgentsResponse(await readJsonSafe(agentsRes));
  const convsParsed = parseOversightListConversationsResponse(
    await readJsonSafe(convsRes),
  );
  if (agentsParsed === undefined || convsParsed === undefined) {
    throw new Error("Invalid oversight sidebar payload");
  }
  const hasOwnedAgents = agentsParsed.agents.some(
    (agent) =>
      agent.active && agent.ownerParticipantId === params.viewerParticipantId,
  );
  const conversations = convsParsed.conversations;
  return {
    hasOwnedAgents: hasOwnedAgents || conversations.length > 0,
    conversations,
  };
}

export function conversationOptions(view: WorkspaceShellView) {
  return [
    ...view.channels
      .filter((c) => !c.archivedAt)
      .map((c) => ({ id: c.conversationId, label: "#" + c.slug })),
    ...view.directMessages.map((dm) => ({
      id: dm.conversationId,
      label: formatDirectMessageLabel(dm, view.viewer.participantId),
    })),
  ];
}
