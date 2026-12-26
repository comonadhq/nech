import {
  readWorkAddress,
  writeWorkAddress,
  type WorkSearch,
} from "./work-address";

type PageSearch = Readonly<
  Record<string, string | readonly string[] | undefined>
>;

const readText = (search: PageSearch, name: string): string | undefined => {
  const value = search[name];
  return typeof value === "string" ? value : undefined;
};

export function buildWorkHref(
  workspaceSlug: string,
  search: WorkSearch,
): string {
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(
    writeWorkAddress(readWorkAddress(search)),
  ))
    if (value !== null) query.set(name, value);
  const path = `/w/${workspaceSlug}/work`;
  return query.size === 0 ? path : `${path}?${query}`;
}

export function findWorkHrefOfApprovals(
  workspaceSlug: string,
  search: PageSearch,
  viewerId: string | null,
): string {
  const tab = readText(search, "tab");
  return buildWorkHref(workspaceSlug, {
    view: "approvals",
    approvalId: readText(search, "approvalId"),
    in: readText(search, "conversationId"),
    answer: readText(search, "status"),
    ...(viewerId !== null && tab === "awaiting"
      ? { show: "waiting", who: viewerId }
      : {}),
    ...(viewerId !== null && tab === "requested" ? { from: viewerId } : {}),
  });
}

export function findWorkHrefOfTasks(
  workspaceSlug: string,
  kind: "request" | "handoff",
  search: PageSearch,
): string {
  const itemId = readText(
    search,
    kind === "request" ? "requestId" : "handoffId",
  );
  const href = buildWorkHref(workspaceSlug, {
    requestId: kind === "request" ? itemId : null,
    handoffId: kind === "handoff" ? itemId : null,
  });
  return href.includes("?") ? href : buildWorkHref(workspaceSlug, { kind });
}

export const findWorkHrefOfChat = (
  workspaceSlug: string,
  conversationId: string,
): string => buildWorkHref(workspaceSlug, { in: conversationId });
