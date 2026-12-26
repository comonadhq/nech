"use client";

import {
  Badge,
  Button,
  buttonVariants,
  cn,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@nech/ui";
import {
  BookOpen,
  ClipboardCheck,
  House,
  MessageSquare,
  Settings,
  Users,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import type * as React from "react";
import { describeForYou, type ChatNumbers } from "../../lib/chats-model";
import {
  formatCount,
  isActiveGroup,
  type NavigationGroup,
  type NavigationGroupId,
} from "../../lib/navigation-model";
import { useNeedsYouCount } from "../home/needs-you-count";

export interface GroupNews {
  readonly count: number;
  readonly words: string;
}

export function readGroupNews(
  { id }: Pick<NavigationGroup, "id">,
  needsYou: number | null,
  forYou: ChatNumbers | null,
): GroupNews | null {
  if (id === "home" && needsYou !== null && needsYou > 0)
    return {
      count: needsYou,
      words: `${needsYou} ${needsYou === 1 ? "needs" : "need"} you`,
    };
  if (id !== "chats" || forYou === null) return null;
  const count = forYou.mentions + forYou.directMessages;
  return count === 0 ? null : { count, words: describeForYou(forYou) };
}

export function describeGroup(
  group: NavigationGroup,
  news: GroupNews | null,
): string {
  return news === null ? group.name : `${group.name}, ${news.words}`;
}

export const GROUP_ICONS: Readonly<Record<NavigationGroupId, LucideIcon>> = {
  home: House,
  chats: MessageSquare,
  work: ClipboardCheck,
  people: Users,
  library: BookOpen,
  settings: Settings,
};

export const RAIL_ICON_BUTTON_CLASS = cn(
  buttonVariants({ variant: "sidebar", size: "icon" }),
  "relative h-9 w-9 justify-center text-sidebar-ink",
);

export function groupCurrent(
  group: NavigationGroup,
  pathname: string | null,
): "page" | "true" | undefined {
  if (!isActiveGroup(group, pathname)) return undefined;
  return group.href === pathname ? "page" : "true";
}

export function NavigationLinks({
  groups,
  pathname,
  forYou = null,
  onNavigate,
}: {
  readonly groups: readonly NavigationGroup[];
  readonly pathname: string | null;
  readonly forYou?: ChatNumbers | null;
  readonly onNavigate?: (() => void) | undefined;
}): React.JSX.Element {
  const needsYou = useNeedsYouCount();
  return (
    <>
      {groups.map((group) => {
        const Icon = GROUP_ICONS[group.id];
        const isActive = isActiveGroup(group, pathname);
        const news = readGroupNews(group, needsYou, forYou);
        return (
          <Button
            key={group.id}
            variant="sidebar"
            size="sm"
            data-active={isActive}
            aria-current={groupCurrent(group, pathname)}
            render={<Link href={group.href} onClick={() => onNavigate?.()} />}
            className="px-2.5"
          >
            <Icon className="h-4 w-4" aria-hidden />
            {group.name}
            {news === null ? null : (
              <Badge tone="accent" className="ml-auto">
                <span
                  aria-hidden="true"
                  data-testid={
                    group.id === "home" ? "needs-you-count" : "chats-count"
                  }
                >
                  {formatCount(news.count)}
                </span>
                <span className="sr-only">{news.words}</span>
              </Badge>
            )}
          </Button>
        );
      })}
    </>
  );
}

export function RailNavigationLinks({
  groups,
  pathname,
}: {
  readonly groups: readonly NavigationGroup[];
  readonly pathname: string | null;
}): React.JSX.Element {
  const needsYou = useNeedsYouCount();
  return (
    <>
      {groups.map((group) => {
        const Icon = GROUP_ICONS[group.id];
        const isActive = isActiveGroup(group, pathname);
        const news = readGroupNews(group, needsYou, null);
        return (
          <Tooltip key={group.id}>
            <TooltipTrigger
              aria-label={describeGroup(group, news)}
              data-active={isActive ? "true" : "false"}
              aria-current={groupCurrent(group, pathname)}
              render={
                <Link href={group.href} className={RAIL_ICON_BUTTON_CLASS} />
              }
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
              {news === null ? null : (
                <span
                  aria-hidden="true"
                  data-testid="needs-you-count"
                  className="absolute -top-0.5 -right-0.5 rounded-full bg-accent px-1 text-[10px] font-semibold text-accent-ink"
                >
                  {formatCount(news.count)}
                </span>
              )}
            </TooltipTrigger>
            <TooltipContent side="right">
              {describeGroup(group, news)}
            </TooltipContent>
          </Tooltip>
        );
      })}
    </>
  );
}
