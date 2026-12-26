"use client";

import {
  Drawer,
  DrawerBackdrop,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerTitle,
  useShortcut,
} from "@nech/ui";
import { X } from "lucide-react";
import * as React from "react";
import {
  WorkspaceSidebarContent,
  type WorkspaceSidebarContentProps,
} from "./workspace-sidebar";

export interface MobileNavDrawerProps extends Omit<
  WorkspaceSidebarContentProps,
  "chats" | "headerAction" | "onMinimizeSidebar"
> {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onNavigate: () => void;
  readonly onDrawerExited: () => void;
}

export function MobileNavDrawer({
  open,
  onOpenChange,
  onDrawerExited,
  ...content
}: MobileNavDrawerProps): React.JSX.Element {
  const drawerLayerRef = React.useRef<HTMLDivElement | null>(null);
  useShortcut("mod+k", content.onOpenQuickSwitch, {
    layer: drawerLayerRef,
    when: () => open,
  });

  return (
    <Drawer
      open={open}
      side="left"
      modal
      onOpenChange={onOpenChange}
      onOpenChangeComplete={(nextOpen) => {
        if (!nextOpen) onDrawerExited();
      }}
    >
      <DrawerBackdrop />
      <DrawerContent
        side="left"
        data-testid="mobile-nav-drawer"
        className="w-[min(20rem,88vw)] max-w-none border-sidebar-border bg-sidebar p-0 text-sidebar-ink"
      >
        <div ref={drawerLayerRef} className="flex min-h-0 flex-1 flex-col">
          <DrawerTitle className="sr-only">Workspace navigation</DrawerTitle>
          <DrawerDescription className="sr-only">
            The workspace, all pages, settings and your account.
          </DrawerDescription>
          <WorkspaceSidebarContent
            {...content}
            headerAction={
              <DrawerClose
                aria-label="Close navigation"
                data-testid="mobile-nav-close"
                className="h-8 w-8 border-sidebar-border bg-sidebar-surface px-0 text-sidebar-ink hover:bg-sidebar-hover"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </DrawerClose>
            }
          />
        </div>
      </DrawerContent>
    </Drawer>
  );
}
