import { EXPECTED_WORKSPACE_ID_HEADER } from "./active-workspace";
import type { ChatScope } from "./chat-memory";
import {
  ADD_AGAIN_WORDS,
  ARCHIVED_WORDS,
  NO_SPACE_WORDS,
  NOT_TAKEN_WORDS,
  READ_ONLY_WORDS,
} from "./file-words";
import { readApiErrorDto, readJsonSafe } from "./shared";
import { fetchWorkspaceApi } from "./workspace-fetch";

export const READ_TIMEOUT_MS = 15_000;
const TITLE_MAX_CHARACTERS = 200;
export const NO_ACCESS: ReadonlySet<number> = new Set([403, 404]);

export function titleWords(title: string): string {
  return [...title].slice(0, TITLE_MAX_CHARACTERS).join("");
}

export function refusalWords(payload: unknown): string {
  const { code, message = "" } = readApiErrorDto(payload) ?? {};
  const words = message.replace(/\.$/, "");
  if (words.startsWith("Nech ")) return words;
  if (words.startsWith("workspace storage")) return NO_SPACE_WORDS;
  if (words.startsWith("workspace is read-only")) return READ_ONLY_WORDS;
  if (words.endsWith("archived conversation")) return ARCHIVED_WORDS;
  if (code === "CONFLICT") return ADD_AGAIN_WORDS;
  const isLimitOfThePerson =
    code === "QUOTA_EXCEEDED" && !/^workspace |^$/.test(words);
  return isLimitOfThePerson ? words : NOT_TAKEN_WORDS;
}

export function pathOf({ workspaceSlug }: ChatScope): string {
  return `/api/workspaces/${encodeURIComponent(workspaceSlug)}/artefacts`;
}

export function headersOf({ workspaceId }: ChatScope): Record<string, string> {
  return {
    accept: "application/json",
    [EXPECTED_WORKSPACE_ID_HEADER]: workspaceId,
  };
}

export interface FullAnswer {
  readonly status: number;
  readonly ok: boolean;
  readonly retryAfter: string | null;
  readonly payload: unknown;
}

export async function fetchInTime(
  path: string,
  init: RequestInit,
  signal: AbortSignal,
  timeoutMs: number,
): Promise<FullAnswer> {
  const control = new AbortController();
  const over = Promise.withResolvers<never>();
  const stop = () => {
    control.abort();
    over.reject(new Error("no answer in time"));
  };
  const call = async (): Promise<FullAnswer> => {
    const response = await fetchWorkspaceApi(path, {
      ...init,
      signal: control.signal,
    });
    const payload = await readJsonSafe(response);
    return {
      status: response.status,
      ok: response.ok,
      retryAfter: response.headers.get("Retry-After"),
      payload,
    };
  };
  const timer = setTimeout(stop, timeoutMs);
  signal.addEventListener("abort", stop, { once: true });
  if (signal.aborted) stop();
  try {
    return await Promise.race([call(), over.promise]);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", stop);
  }
}

export function postInTime(
  scope: ChatScope,
  path: string,
  body: unknown,
  signal: AbortSignal,
): Promise<FullAnswer> {
  return fetchInTime(
    `${pathOf(scope)}${path}`,
    {
      method: "POST",
      headers: { ...headersOf(scope), "content-type": "application/json" },
      body: JSON.stringify(body),
    },
    signal,
    READ_TIMEOUT_MS,
  );
}

export function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const end = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", end);
      resolve();
    };
    const timer = setTimeout(end, ms);
    signal.addEventListener("abort", end, { once: true });
  });
}
