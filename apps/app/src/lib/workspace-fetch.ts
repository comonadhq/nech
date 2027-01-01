import { EXPECTED_WORKSPACE_ID_HEADER, MOVED_HEADER } from "./active-workspace";
import { readJsonSafe } from "./shared";
import {
  EXPECTED_PERSON_ID_HEADER,
  isSessionReplaced,
  tabPerson,
} from "./tab-person";

interface ActiveTabWorkspace {
  readonly workspaceId: string;
  readonly workspaceSlug: string;
  readonly moved: () => void;
  openingPath: string | null;
}

let activeTabWorkspace: ActiveTabWorkspace | null = null;

export function prepareWorkspaceMove(
  here: string,
  workspaceId: string,
  slug: string,
): string | null {
  const tab = activeTabWorkspace;
  if (tab?.workspaceId !== workspaceId) return null;
  const url = new URL(here);
  if (url.pathname.split("/")[2] !== tab.workspaceSlug) return null;
  url.pathname = url.pathname.replace(`/w/${tab.workspaceSlug}`, `/w/${slug}`);
  tab.openingPath = url.pathname;
  return url.href;
}

export function withPageWorkspace(
  send: typeof fetch,
  location: Pick<Location, "href" | "origin" | "pathname">,
): typeof fetch {
  return Object.assign((input: RequestInfo | URL, init?: RequestInit) => {
    const tab = activeTabWorkspace;
    if (
      !tab ||
      !init?.headers ||
      input instanceof Request ||
      (init.method ?? "GET") !== "GET"
    )
      return send(input, init);
    const headers = new Headers(init.headers);
    if (
      headers.get("rsc") !== "1" ||
      headers.has("next-router-prefetch") ||
      !headers.has("next-router-state-tree")
    )
      return send(input, init);
    const url = new URL(input, location.href);
    if (url.origin !== location.origin || !url.pathname.startsWith("/w/"))
      return send(input, init);
    if (url.pathname === tab.openingPath) tab.openingPath = null;
    else if (
      url.pathname !== location.pathname ||
      url.pathname.split("/")[2] !== tab.workspaceSlug
    )
      return send(input, init);
    headers.set(EXPECTED_WORKSPACE_ID_HEADER, tab.workspaceId);
    return send(input, { ...init, headers, mode: "same-origin" });
  }, send);
}

export function bindActiveTabWorkspace(
  workspaceId: string,
  workspaceSlug: string,
  moved = () => {},
): () => void {
  const next: ActiveTabWorkspace = {
    moved,
    openingPath: null,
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

function findBoundWorkspaceId(input: string | URL): string | null {
  return activeTabWorkspace !== null &&
    extractWorkspaceSlugFromRequestUrl(input) ===
      activeTabWorkspace.workspaceSlug
    ? activeTabWorkspace.workspaceId
    : null;
}

function isOwnServer(input: string | URL): boolean {
  return typeof input === "string" && input.startsWith("/")
    ? !input.startsWith("//")
    : new URL(input).origin === window.location.origin;
}

function nameTabIdentity(
  input: string | URL,
  init: RequestInit | undefined,
): RequestInit | undefined {
  const personId = isOwnServer(input) ? tabPerson.getId() : null;
  const workspaceId = findBoundWorkspaceId(input);
  if (personId === null && workspaceId === null) return init;
  const headers = new Headers(init?.headers);
  if (personId !== null) headers.set(EXPECTED_PERSON_ID_HEADER, personId);
  if (workspaceId !== null && !headers.has(EXPECTED_WORKSPACE_ID_HEADER))
    headers.set(EXPECTED_WORKSPACE_ID_HEADER, workspaceId);
  return { ...init, headers };
}

export async function fetchWorkspaceApi(
  input: string | URL,
  init?: RequestInit,
): Promise<Response> {
  const tab = activeTabWorkspace;
  const named = nameTabIdentity(input, init);
  const response = await fetch(input, named);
  if (response.status === 401 && (await tabPerson.hasSignedOut()))
    return new Promise(() => undefined);
  if (response.ok) tabPerson.confirm();
  if (tab && tab === activeTabWorkspace && response.headers.has(MOVED_HEADER)) {
    const id = new Headers(named?.headers).get(EXPECTED_WORKSPACE_ID_HEADER);
    if (id && id === findBoundWorkspaceId(input)) tab.moved();
  } else if (
    response.status === 409 &&
    isSessionReplaced(await readJsonSafe(response.clone()))
  )
    tabPerson.leave();
  return response;
}
