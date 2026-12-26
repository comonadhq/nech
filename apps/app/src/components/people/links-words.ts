import type { InvitationRow } from "../../lib/contacts-model";
import type { NotDecidedItem } from "../../lib/decision-news";
import { nameChatForViewer } from "../../lib/guest-rows";
import { buildPeopleHref } from "../../lib/people-address";
import { capitalize } from "../../lib/work-words";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { isShareLinkLiveAt } from "../contacts/external-access";
import { describeShareWindow } from "../contacts/share-model";
import { writeUtcTime } from "./guest-words";

export type LinkState = "open" | "used" | "stopped" | "ended";

export interface ShownLink {
  readonly link: InvitationRow;
  readonly state: LinkState;
}

export interface LinkGroups {
  readonly open: readonly ShownLink[];
  readonly before: readonly ShownLink[];
}

export const LINK_STATE_WORDS = {
  open: "Open",
  used: "Used",
  stopped: "Stopped",
  ended: "Ended",
} as const satisfies Readonly<Record<LinkState, string>>;

const LINK_ITEM = "link:";

export const isLinkItem = ({
  itemId,
}: Pick<NotDecidedItem, "itemId">): boolean => itemId.startsWith(LINK_ITEM);

export const nameLinkChat = (
  view: WorkspaceShellView,
  { conversationId }: Pick<InvitationRow, "conversationId">,
): string => nameChatForViewer(view, conversationId) ?? "a channel";

export const nameLinkItem = (
  view: WorkspaceShellView,
  link: Pick<InvitationRow, "id" | "conversationId" | "createdAt">,
): Omit<NotDecidedItem, "refusal"> => ({
  workspaceId: view.workspace.id,
  itemId: `${LINK_ITEM}${link.id}`,
  href: buildPeopleHref(view.workspace.slug, { open: { kind: "links" } }),
  itemName: `Stop link to ${nameLinkChat(view, link)}, made ${writeUtcTime(link.createdAt)}`,
});

export function readLinkState(link: InvitationRow, nowMs: number): LinkState {
  switch (link.status) {
    case "live":
      return isShareLinkLiveAt(link, nowMs) ? "open" : "ended";
    case "redeemed":
      return "used";
    case "revoked":
      return "stopped";
    case "expired":
      return "ended";
    default: {
      const unhandled: never = link.status;
      return unhandled;
    }
  }
}

export function groupLinks(
  links: readonly InvitationRow[],
  nowMs: number,
): LinkGroups {
  const shown = links
    .toSorted(
      (a, b) =>
        Date.parse(b.createdAt) - Date.parse(a.createdAt) ||
        a.id.localeCompare(b.id),
    )
    .map((link): ShownLink => ({ link, state: readLinkState(link, nowMs) }));
  return {
    open: shown.filter(({ state }) => state === "open"),
    before: shown.filter(({ state }) => state !== "open"),
  };
}

export function describeLink(
  {
    historyMode,
    accessMode,
    requireApproval,
  }: Pick<InvitationRow, "historyMode" | "accessMode" | "requireApproval">,
  isManager: boolean,
): string {
  return [
    capitalize(describeShareWindow(historyMode).toLowerCase()),
    accessMode === "web_view" ? "Browser or AI" : "AI only",
    !requireApproval
      ? "The guest is in at once"
      : isManager
        ? "You let the guest in"
        : "The person who manages the channel lets the guest in",
  ]
    .map((sentence) => `${sentence}.`)
    .join(" ");
}

export function describeLinkTimes(
  { link, state }: ShownLink,
  nowMs: number,
): string {
  const { createdAt, expiresAt, hardExpiresAt } = link;
  const linkEndMs = Date.parse(expiresAt);
  const accessEndMs = hardExpiresAt === null ? null : Date.parse(hardExpiresAt);
  const made = `Made ${writeUtcTime(createdAt)}`;
  const times = ((): readonly string[] => {
    switch (state) {
      case "open":
        return [
          accessEndMs === null || linkEndMs < accessEndMs
            ? `Link ends ${writeUtcTime(expiresAt)}`
            : null,
          hardExpiresAt === null
            ? null
            : `Access ends ${writeUtcTime(hardExpiresAt)}`,
        ].filter((time) => time !== null);
      case "used":
        return hardExpiresAt === null || accessEndMs === null
          ? []
          : [
              `Access ${accessEndMs > nowMs ? "ends" : "ended"} ${writeUtcTime(hardExpiresAt)} at the latest`,
            ];
      case "ended":
        return [
          `Link ended ${writeUtcTime(
            hardExpiresAt !== null &&
              accessEndMs !== null &&
              accessEndMs < linkEndMs
              ? hardExpiresAt
              : expiresAt,
          )}`,
        ];
      case "stopped":
        return [];
      default: {
        const unhandled: never = state;
        return unhandled;
      }
    }
  })();
  return [...times, made].map((sentence) => `${sentence}.`).join(" ");
}
