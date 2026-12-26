"use client";

import { CompactButton, PageBar, type PageBarProps } from "@nech/ui";
import { Menu } from "lucide-react";
import * as React from "react";

export interface FrameNavigation {
  readonly isOpen: boolean;
  readonly open: () => void;
}

const FrameNavigationContext = React.createContext<FrameNavigation | null>(
  null,
);
export const FrameNavigationProvider = FrameNavigationContext.Provider;

export type FramePageBarProps = Omit<PageBarProps, "navigation">;

export function FramePageBar(props: FramePageBarProps): React.JSX.Element {
  const navigation = React.useContext(FrameNavigationContext);
  if (navigation === null) return <PageBar {...props} />;
  return (
    <div data-slot="frame-page-bar" className="contents">
      <PageBar
        {...props}
        navigation={
          <CompactButton
            variant="ghost"
            size="bar-icon"
            aria-label="Open navigation"
            aria-expanded={navigation.isOpen}
            data-testid="mobile-nav-trigger"
            onClick={navigation.open}
          >
            <Menu aria-hidden="true" className="h-5 w-5" />
          </CompactButton>
        }
      />
    </div>
  );
}
