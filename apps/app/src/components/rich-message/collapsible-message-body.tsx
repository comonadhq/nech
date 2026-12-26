"use client";

import { Button, cn, isElementVisibleInScrollAncestors } from "@nech/ui";
import * as React from "react";

export const COLLAPSE_MAX_HEIGHT_PX = 320;
export const FOLDED_TEXT = {
  maxHeightPx: COLLAPSE_MAX_HEIGHT_PX,
  buttonHeightPx: 32,
} as const;

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? React.useLayoutEffect : React.useEffect;

export interface CollapseDisplayState {
  readonly clipped: boolean;
  readonly showToggle: boolean;
}

export function computeCollapseDisplay(input: {
  readonly enabled: boolean;
  readonly canMeasure: boolean;
  readonly measuredHeightPx: number;
  readonly expanded: boolean;
}): CollapseDisplayState {
  if (!input.enabled || !input.canMeasure) {
    return { clipped: false, showToggle: false };
  }
  const overflows = input.measuredHeightPx > COLLAPSE_MAX_HEIGHT_PX;
  if (!overflows) {
    return { clipped: false, showToggle: false };
  }
  return {
    clipped: !input.expanded,
    showToggle: true,
  };
}

export interface CollapsibleMessageBodyProps {
  readonly enabled: boolean;
  readonly contentSignature: string;
  readonly bodyTestId?: string | undefined;
  readonly bodyClassName?: string | undefined;
  readonly children: React.ReactNode;
}

export function CollapsibleMessageBody({
  enabled,
  contentSignature,
  bodyTestId,
  bodyClassName,
  children,
}: CollapsibleMessageBodyProps): React.JSX.Element {
  const regionId = React.useId();
  const contentRef = React.useRef<HTMLDivElement | null>(null);
  const pendingFocusTargetRef = React.useRef<HTMLElement | null>(null);
  const [canMeasure, setCanMeasure] = React.useState(false);
  const [measuredHeightPx, setMeasuredHeightPx] = React.useState(0);
  const [expanded, setExpanded] = React.useState(false);

  React.useEffect(() => {
    if (!enabled || typeof ResizeObserver === "undefined") {
      pendingFocusTargetRef.current = null;
      setCanMeasure(false);
      setMeasuredHeightPx(0);
      setExpanded(false);
      return;
    }
    const element = contentRef.current;
    if (element === null) return;
    setCanMeasure(true);

    const measure = (): void => {
      const nextHeight = element.scrollHeight;
      setMeasuredHeightPx(nextHeight);
      if (nextHeight <= COLLAPSE_MAX_HEIGHT_PX) {
        setExpanded(false);
      }
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => {
      pendingFocusTargetRef.current = null;
      observer.disconnect();
    };
  }, [enabled, contentSignature]);

  useIsomorphicLayoutEffect(() => {
    if (!expanded) {
      pendingFocusTargetRef.current = null;
      return;
    }
    const target = pendingFocusTargetRef.current;
    if (target === null) return;
    pendingFocusTargetRef.current = null;
    if (
      target.isConnected &&
      document.activeElement === target &&
      typeof target.scrollIntoView === "function" &&
      !isElementVisibleInScrollAncestors(target)
    ) {
      target.scrollIntoView({ block: "center", inline: "nearest" });
    }
  }, [expanded]);

  const { clipped, showToggle } = computeCollapseDisplay({
    enabled,
    canMeasure,
    measuredHeightPx,
    expanded,
  });

  useIsomorphicLayoutEffect(() => {
    const region = contentRef.current?.parentElement;
    if (!canMeasure || region === null || region === undefined) return;
    region.style.removeProperty("overflow-y");
    if (region.scrollTop > 0 || region.contains(document.activeElement))
      setExpanded(true);
    region.parentElement?.style.removeProperty("padding-bottom");
  }, [canMeasure]);

  useIsomorphicLayoutEffect(() => {
    const region = contentRef.current?.parentElement;
    if (!expanded && canMeasure && region) region.scrollTop = 0;
  }, [canMeasure, expanded]);

  if (!enabled) {
    return (
      <div data-testid={bodyTestId} className={cn("space-y-2", bodyClassName)}>
        {children}
      </div>
    );
  }

  return (
    <div data-testid="collapsible-message-run" suppressHydrationWarning>
      <div
        suppressHydrationWarning
        id={regionId}
        data-testid={bodyTestId}
        data-clipped={clipped ? "true" : "false"}
        style={
          clipped ? { maxHeight: `${COLLAPSE_MAX_HEIGHT_PX}px` } : undefined
        }
        onFocusCapture={(event) => {
          if (clipped) {
            pendingFocusTargetRef.current =
              event.target instanceof HTMLElement ? event.target : null;
            setExpanded(true);
          }
        }}
        className={cn(
          bodyClassName,
          clipped
            ? "overflow-hidden [mask-image:linear-gradient(to_bottom,black_72%,transparent)]"
            : undefined,
        )}
      >
        <div ref={contentRef} className="space-y-2">
          {children}
        </div>
      </div>
      {showToggle ? (
        <div className="mt-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-expanded={expanded}
            aria-controls={regionId}
            data-testid="message-collapse-toggle"
            className="h-7 px-2 text-xs text-accent hover:text-accent-hover"
            onClick={() => setExpanded((current) => !current)}
          >
            {expanded ? "Show less" : "Show more"}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
