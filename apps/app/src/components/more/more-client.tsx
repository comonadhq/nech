"use client";

import {
  Avatar,
  AvatarFallback,
  Badge,
  Button,
  cn,
  ListPage,
  MenuTrigger,
} from "@nech/ui";
import { ChevronDown, ChevronRight } from "lucide-react";
import Link from "next/link";
import { formatCount } from "../../lib/navigation-model";
import { buildPeopleHref } from "../../lib/people-address";
import { initialsFor } from "../../lib/shared";
import { AccountMenu } from "../chrome/account-menu";
import { FramePageBar, useFrameNavigation } from "../chrome/frame-page-bar";
import { GROUP_ICONS, readGroupNews } from "../chrome/navigation-links";
import { WorkspaceMenu } from "../chrome/workspace-menu";
import { REALTIME_LABEL } from "../chrome/realtime-label";
import { useNeedsYouCount } from "../home/needs-you-count";
import { useWorkspaceChrome } from "../workspace-chrome";

const ROW =
  "flex w-full min-w-0 items-center justify-start gap-3 rounded-none px-4 text-left text-[0.9375rem]/5 font-medium text-ink hover:bg-surface-hover focus-visible:-outline-offset-2";

function MenuRow({
  label,
  name,
  status,
}: {
  readonly label: "Workspace" | "Account";
  readonly name: string;
  readonly status?: string;
}) {
  return (
    <MenuTrigger className={cn(ROW, "h-16 cursor-pointer")}>
      <Avatar
        aria-hidden="true"
        className={cn(
          "size-8 shrink-0 bg-accent text-accent-ink",
          label === "Workspace" && "rounded-lg",
        )}
      >
        <AvatarFallback>{initialsFor(name)}</AvatarFallback>
      </Avatar>
      <span className="min-w-0 flex-1">
        <span className="block text-[0.8125rem]/5 font-normal text-ink-muted">
          {label}
        </span>
        <span className="block truncate">{name}</span>
      </span>
      {status ? (
        <span className="text-[0.8125rem] font-normal text-ink-muted">
          {status}
        </span>
      ) : null}
      <ChevronDown aria-hidden className="size-4 shrink-0 text-ink-muted" />
    </MenuTrigger>
  );
}

export function MoreClient() {
  const chrome = useWorkspaceChrome();
  const frame = useFrameNavigation();
  const needsYou = useNeedsYouCount();
  if (chrome.status !== "ready" || !frame) return null;
  const { sidebar: view, viewer, realtimeStatus } = chrome;
  return (
    <ListPage
      bar={<FramePageBar title="More" wayOut="tabs" hasSearch actions={null} />}
    >
      <nav
        aria-label="More"
        className="grid max-w-2xl min-w-0 grid-cols-2 max-[30rem]:grid-cols-1 max-md:tall:grid-cols-1"
      >
        {frame.phoneGroups.map((group) => {
          const Icon = GROUP_ICONS[group.id];
          const news = readGroupNews(group, needsYou, frame.forYou);
          const main = group.id !== "library" && group.id !== "settings";
          return (
            <Button
              key={group.id}
              variant="ghost"
              render={<Link href={group.href} />}
              className={cn(ROW, "h-12", main && "max-md:tall:hidden")}
            >
              <span className="grid size-8 shrink-0 place-items-center">
                <Icon aria-hidden className="size-5" />
              </span>
              <span className="min-w-0 flex-1 truncate">{group.name}</span>
              {news ? (
                <Badge tone="accent">
                  <span aria-hidden="true">{formatCount(news.count)}</span>
                  <span className="sr-only">{news.words}</span>
                </Badge>
              ) : null}
              <ChevronRight
                aria-hidden
                className="size-4 shrink-0 text-ink-muted"
              />
            </Button>
          );
        })}
        <div className="col-span-full mx-4 my-2 border-t border-edge" />
        <WorkspaceMenu
          view={view}
          variant={
            <MenuRow
              label="Workspace"
              name={view.workspace.name}
              status={REALTIME_LABEL[realtimeStatus]}
            />
          }
        />
        <AccountMenu
          viewer={viewer}
          signingOut={frame.signingOut}
          onSignOut={frame.onSignOut}
          variant={<MenuRow label="Account" name={viewer.displayName} />}
          profileHref={buildPeopleHref(chrome.workspaceSlug, {
            open: { kind: "participant", participantId: viewer.participantId },
          })}
        />
      </nav>
    </ListPage>
  );
}
