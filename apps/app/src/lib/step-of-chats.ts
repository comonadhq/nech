const CHAT_PATH = /^\/w\/([^/]+)\/(?:channels|dm|communications)\/[^/]+$/u;

export interface HistoryStep {
  readonly key: string;
  readonly url: string | null;
  readonly sameDocument: boolean;
}

export function isChatPath(path: string, workspaceSlug: string): boolean {
  return CHAT_PATH.exec(path)?.[1] === workspaceSlug;
}

export function findStepOfChats(
  below: readonly HistoryStep[],
  workspaceSlug: string,
): string | null {
  for (const { key, url, sameDocument } of below) {
    if (url === null || !sameDocument) return null;
    const { pathname } = new URL(url);
    if (pathname === `/w/${workspaceSlug}/chats`) return key;
    if (!isChatPath(pathname, workspaceSlug)) return null;
  }
  return null;
}

export function pageSection(path: string): string {
  return path
    .replace(/\/(memory|knowledge|artefacts)$/u, "/library")
    .replace(/\/(governance|adapters|billing|activity)$/u, "/settings");
}

export function findPageStep(
  below: readonly HistoryStep[],
  workspaceSlug: string,
  current: string,
): string | null {
  const base = "/w/" + workspaceSlug;
  for (const { key, url, sameDocument } of below) {
    if (url === null || !sameDocument) return null;
    const { pathname } = new URL(url);
    if (pathname !== base && !pathname.startsWith(base + "/")) return null;
    if (pageSection(pathname) !== pageSection(current)) return key;
  }
  return null;
}
