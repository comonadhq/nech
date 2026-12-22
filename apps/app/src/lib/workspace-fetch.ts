import { EXPECTED_WORKSPACE_ID_HEADER } from "./active-workspace";

interface ActiveTabWorkspace {
  readonly workspaceId: string;
  readonly workspaceSlug: string;
}

let activeTabWorkspace: ActiveTabWorkspace | null = null;

export function bindActiveTabWorkspace(
  workspaceId: string,
  workspaceSlug: string,
): () => void {
  const next: ActiveTabWorkspace = {
    workspaceId,
    workspaceSlug: workspaceSlug.trim().toLowerCase(),
  };
  activeTabWorkspace = next;
  return () => {
    if (activeTabWorkspace === next) {
      activeTabWorkspace = null;
    }
  };
}

function extractWorkspaceSlugFromRequestUrl(
  input: string | URL,
): string | null {
  let pathname: string;
  if (input instanceof URL) {
    pathname = input.pathname;
  } else if (input.startsWith("/")) {
    const queryIdx = input.indexOf("?");
    const hashIdx = input.indexOf("#");
    const endIdx =
      queryIdx >= 0 && hashIdx >= 0
        ? Math.min(queryIdx, hashIdx)
        : queryIdx >= 0
          ? queryIdx
          : hashIdx >= 0
            ? hashIdx
            : input.length;
    pathname = input.slice(0, endIdx);
  } else {
    try {
      pathname = new URL(input).pathname;
    } catch {
      return null;
    }
  }
  const prefix = "/api/workspaces/";
  if (!pathname.startsWith(prefix)) return null;
  const rest = pathname.slice(prefix.length);
  const slashIdx = rest.indexOf("/");
  const rawSlug = slashIdx === -1 ? rest : rest.slice(0, slashIdx);
  if (rawSlug === "") return null;
  try {
    return decodeURIComponent(rawSlug).trim().toLowerCase();
  } catch {
    return null;
  }
}

function hasExpectedWorkspaceHeader(headers: HeadersInit | undefined): boolean {
  if (headers === undefined) return false;
  if (headers instanceof Headers) {
    return headers.has(EXPECTED_WORKSPACE_ID_HEADER);
  }
  if (Array.isArray(headers)) {
    return headers.some(
      (pair) => pair[0].toLowerCase() === EXPECTED_WORKSPACE_ID_HEADER,
    );
  }
  return Object.keys(headers).some(
    (key) => key.toLowerCase() === EXPECTED_WORKSPACE_ID_HEADER,
  );
}

function mergeExpectedWorkspaceHeader(
  headers: HeadersInit | undefined,
  workspaceId: string,
): HeadersInit {
  if (headers === undefined) {
    return { [EXPECTED_WORKSPACE_ID_HEADER]: workspaceId };
  }
  if (headers instanceof Headers) {
    const copy = new Headers(headers);
    copy.set(EXPECTED_WORKSPACE_ID_HEADER, workspaceId);
    return copy;
  }
  if (Array.isArray(headers)) {
    return [...headers, [EXPECTED_WORKSPACE_ID_HEADER, workspaceId]];
  }
  return {
    ...headers,
    [EXPECTED_WORKSPACE_ID_HEADER]: workspaceId,
  };
}

export function fetchWorkspaceApi(
  input: string | URL,
  init?: RequestInit,
): Promise<Response> {
  const bound = activeTabWorkspace;
  if (bound === null || hasExpectedWorkspaceHeader(init?.headers)) {
    return fetch(input, init);
  }
  const slug = extractWorkspaceSlugFromRequestUrl(input);
  if (slug === null || slug !== bound.workspaceSlug) {
    return fetch(input, init);
  }
  return fetch(input, {
    ...init,
    headers: mergeExpectedWorkspaceHeader(init?.headers, bound.workspaceId),
  });
}
