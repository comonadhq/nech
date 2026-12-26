"use client";

import { CompactButton, PageBar, type PageBarProps } from "@nech/ui";
import { Menu, Search } from "lucide-react";
import * as React from "react";
import { BackToChats } from "./back-to-chats";
import type { ChatSteps } from "./use-chat-steps";

export interface FrameNavigation {
  readonly isOpen: boolean;
  readonly open: () => void;
  readonly openQuickSwitch: () => void;
  readonly chatSteps: ChatSteps;
}

const FrameNavigationContext = React.createContext<FrameNavigation | null>(
  null,
);
export const FrameNavigationProvider = FrameNavigationContext.Provider;

export function useFrameNavigation(): FrameNavigation | null {
  return React.useContext(FrameNavigationContext);
}

export type WayOut = "menu" | "tabs" | "chats";

export interface FramePageBarProps extends Omit<PageBarProps, "navigation"> {
  readonly hasSearch?: boolean;
  readonly wayOut?: WayOut;
}

export function FramePageBar({
  hasSearch = false,
  wayOut = "menu",
  actions,
  narrowActions,
  ...props
}: FramePageBarProps): React.JSX.Element {
  const navigation = useFrameNavigation();
  if (navigation === null)
    return (
      <PageBar {...props} actions={actions} narrowActions={narrowActions} />
    );
  const withSearch = (shown: React.ReactNode): React.ReactNode =>
    hasSearch && shown !== undefined ? (
      <>
        <CompactButton
          variant="ghost"
          size="bar-icon"
          aria-label="Quick switch"
          className="md:hidden"
          onClick={navigation.openQuickSwitch}
        >
          <Search aria-hidden="true" className="h-5 w-5" />
        </CompactButton>
        {shown}
      </>
    ) : (
      shown
    );
  return (
    <div data-slot="frame-page-bar" data-way-out={wayOut} className="contents">
      <PageBar
        {...props}
        actions={withSearch(actions)}
        narrowActions={withSearch(narrowActions)}
        navigation={
          wayOut === "chats" ? (
            <BackToChats steps={navigation.chatSteps} />
          ) : (
            <CompactButton
              variant="ghost"
              size="bar-icon"
              aria-label="Open navigation"
              aria-expanded={navigation.isOpen}
              data-testid="mobile-nav-trigger"
              data-low-window={wayOut === "tabs" ? "" : undefined}
              onClick={navigation.open}
            >
              <Menu aria-hidden="true" className="h-5 w-5" />
            </CompactButton>
          )
        }
      />
    </div>
  );
}
