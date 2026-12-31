"use client";
import { groupedRows } from "../channel-groups";

import { Badge, CompactButton, ListGroup, ListLine, ListRow } from "@nech/ui";
import {
  Archive,
  ArrowLeftRight,
  Hash,
  Lock,
  MessageSquare,
  Users,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import type * as React from "react";
import {
  describeNews,
  type ChatRow,
  type ChatSign,
} from "../../lib/chats-model";
import { formatCount } from "../../lib/navigation-model";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import type { JoinChannel } from "../chrome/use-join-channel";

const SIGNS: Readonly<Record<ChatSign, LucideIcon>> = {
  channel: Hash,
  private_channel: Lock,
  direct: MessageSquare,
  group: Users,
  talk: ArrowLeftRight,
};

function ChatBadges({
  sign,
  isArchived,
  forYou,
  others,
}: ChatRow): React.JSX.Element {
  const isDirect = sign === "direct" || sign === "group";
  return (
    <span aria-hidden="true" className="contents">
      {isArchived ? (
        <>
          <Badge className="@max-[24rem]/list:hidden">Archived</Badge>
          <Archive className="hidden h-3.5 w-3.5 text-ink-muted @max-[24rem]/list:block" />
        </>
      ) : null}
      {forYou === 0 ? null : (
        <Badge tone="strong" data-testid="chat-for-you" className="px-2">
          {isDirect ? "" : "@"}
          {formatCount(forYou)}
        </Badge>
      )}
      {others === 0 ? null : (
        <Badge data-testid="chat-others" className="px-2">
          {formatCount(others)}
        </Badge>
      )}
    </span>
  );
}

export function ChatGroup({
  title,
  fact = null,
  rows,
  after,
}: {
  readonly title: string;
  readonly fact?: number | null;
  readonly rows: readonly ChatRow[];
  readonly after?: React.ReactNode;
}): React.JSX.Element {
  return (
    <ListGroup title={title} fact={fact ?? undefined} after={after}>
      {groupedRows(rows, false, (row) => {
        const Sign = SIGNS[row.sign];
        const news = describeNews(row);
        const state = [row.isArchived ? "archived" : "", news]
          .filter((part) => part !== "")
          .join(", ");
        return (
          <ListRow
            key={row.itemId}
            id={row.itemId}
            title={row.name}
            state={state === "" ? undefined : state}
            description={
              row.sign === "private_channel" ? "Private channel" : undefined
            }
            isQuiet
            lead={
              <Sign aria-hidden="true" className="h-4 w-4 text-ink-muted" />
            }
            link={
              <Link
                href={row.href}
                data-testid="chat-row"
                className={news === "" ? undefined : "font-semibold"}
              />
            }
            end={<ChatBadges {...row} />}
          />
        );
      })}
    </ListGroup>
  );
}

export function JoinGroup({
  channels,
  isOpen,
  onOpenChange,
  join,
}: {
  readonly channels: WorkspaceShellView["discoverableChannels"];
  readonly isOpen: boolean;
  readonly onOpenChange: (isOpen: boolean) => void;
  readonly join: JoinChannel;
}): React.JSX.Element {
  return (
    <ListGroup
      title="Channels that you are not in"
      fact={channels.length}
      fold={{ isOpen, onOpenChange, openWord: "Show", closeWord: "Hide" }}
    >
      {channels.map((channel) => (
        <li key={channel.conversationId}>
          <ListLine
            action={
              channel.canJoin ? (
                <CompactButton
                  variant="secondary"
                  className="ml-auto"
                  disabled={join.joiningId !== null}
                  onClick={() => join.join(channel)}
                >
                  {join.joiningId === channel.conversationId
                    ? "Joining..."
                    : "Join"}
                  <span className="sr-only"> {channel.slug}</span>
                </CompactButton>
              ) : (
                <Badge className="ml-auto">Blocked</Badge>
              )
            }
          >
            <span className="min-w-0 truncate text-ink">{channel.slug}</span>
          </ListLine>
        </li>
      ))}
    </ListGroup>
  );
}

export function EmptyGroup({
  children,
  action,
}: {
  readonly children: string;
  readonly action?: React.ReactNode;
}): React.JSX.Element {
  return (
    <div className="grid justify-items-start gap-3 px-4 pt-1 pb-4">
      <p className="text-[0.8125rem]/[1.125rem] text-ink-muted touch:text-[0.9375rem]/[1.25rem]">
        {children}
      </p>
      {action}
    </div>
  );
}
