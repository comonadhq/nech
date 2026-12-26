"use client";

import { ShellTab, ShellTabs } from "@nech/ui";
import { Menu } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import * as React from "react";
import type { ChatNumbers } from "../../lib/chats-model";
import {
  formatCount,
  type NavigationGroup,
  type NavigationGroupId,
} from "../../lib/navigation-model";
import { initialsFor } from "../../lib/shared";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { useNeedsYouCount } from "../home/needs-you-count";
import { describeGroup, GROUP_ICONS, readGroupNews } from "./navigation-links";

const TAB_LABELS: Readonly<Partial<Record<NavigationGroupId, string>>> = {
  home: "Home",
  chats: "Chats",
  work: "Work",
  people: "People",
};

function goToTopOfList(frame: Element | null | undefined): void {
  for (const area of frame?.querySelectorAll(
    "[data-slot=list-scroller], [data-slot=board]",
  ) ?? [])
    area.scrollTop = 0;
}

export function PhoneTabs({
  view,
  forYou,
  groups,
  isMenuOpen,
  onOpenMenu,
}: {
  readonly view: WorkspaceShellView;
  readonly forYou: ChatNumbers;
  readonly groups: readonly NavigationGroup[];
  readonly isMenuOpen: boolean;
  readonly onOpenMenu: () => void;
}): React.JSX.Element {
  const pathname = usePathname();
  const router = useRouter();
  const needsYou = useNeedsYouCount();
  const rowRef = React.useRef<HTMLElement>(null);
  const leavesForRef = React.useRef<string | null>(null);
  React.useEffect(() => {
    leavesForRef.current = null;
  }, [pathname]);
  const { name } = view.workspace;
  const hasOtherWorkspaces = view.memberships.length > 1;

  function stay(): void {
    if (leavesForRef.current !== null) {
      leavesForRef.current = null;
      router.replace(window.location.pathname + window.location.search, {
        scroll: false,
      });
    }
    goToTopOfList(rowRef.current?.parentElement);
  }

  return (
    <ShellTabs ref={rowRef} aria-label="Main pages" data-testid="phone-tabs">
      {groups.map((group) => {
        const label = TAB_LABELS[group.id];
        if (label === undefined) return null;
        const Icon = GROUP_ICONS[group.id];
        const news = readGroupNews(group, needsYou, forYou);
        const isHere = pathname === group.href;
        return (
          <ShellTab
            key={group.id}
            icon={<Icon className="h-5 w-5" />}
            label={label}
            count={news === null ? undefined : formatCount(news.count)}
            hiddenText={describeGroup(group, news).slice(label.length)}
            aria-current={isHere ? "page" : undefined}
            render={
              <Link
                href={group.href}
                onNavigate={(event) => {
                  if (!isHere) {
                    leavesForRef.current = group.href;
                    return;
                  }
                  event.preventDefault();
                  stay();
                }}
              />
            }
          />
        );
      })}
      <ShellTab
        icon={
          hasOtherWorkspaces ? (
            <span className="grid h-5 w-5 place-items-center rounded-[0.3125rem] bg-accent text-[0.625rem]/none font-semibold text-accent-ink">
              {initialsFor(name)}
            </span>
          ) : (
            <Menu className="h-5 w-5" />
          )
        }
        label="More"
        hiddenText={hasOtherWorkspaces ? ` pages, ${name}` : " pages"}
        aria-haspopup="dialog"
        aria-expanded={isMenuOpen}
        onClick={onOpenMenu}
      />
    </ShellTabs>
  );
}
