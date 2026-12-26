"use client";

import * as React from "react";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { useWorkAddress } from "./use-work-address";
import { ApprovalsPage } from "./work-approvals";
import { TasksPage } from "./work-tasks";

const PHONE_BELOW_PX = 512;

function usePageWidth(): readonly [
  number | null,
  React.RefCallback<HTMLElement>,
] {
  const [width, setWidth] = React.useState<number | null>(null);
  const measure = React.useCallback((element: HTMLElement | null) => {
    if (element === null) return;
    const read = () => setWidth(element.clientWidth);
    read();
    const observer = new ResizeObserver(read);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [width, measure];
}

function useFocusOnNewView(view: string) {
  const pageRef = React.useRef<HTMLDivElement>(null);
  const lastView = React.useRef(view);
  React.useEffect(() => {
    if (lastView.current === view) return;
    lastView.current = view;
    if (document.activeElement === document.body)
      pageRef.current
        ?.querySelector<HTMLElement>("[data-view-switch] [aria-checked=true]")
        ?.focus();
  }, [view]);
  return pageRef;
}

export function WorkClient({
  view,
}: {
  readonly view: WorkspaceShellView;
}): React.JSX.Element {
  const address = useWorkAddress();
  const [pageWidth, measurePage] = usePageWidth();
  const pageRef = useFocusOnNewView(address.view);
  const page = {
    view,
    address,
    isPhone: pageWidth !== null && pageWidth < PHONE_BELOW_PX,
  };
  return (
    <div ref={pageRef} className="h-full">
      <div ref={measurePage} className="h-full">
        {address.view === "approvals" ? (
          <ApprovalsPage {...page} />
        ) : (
          <TasksPage {...page} />
        )}
      </div>
    </div>
  );
}
