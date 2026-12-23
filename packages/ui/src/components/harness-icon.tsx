import {
  isHarnessIconId,
  resolveHarnessIconId,
  type HarnessIconId,
} from "@nech/contracts";
import type { ReactNode } from "react";
import { cn } from "../lib/cn";
import {
  HARNESS_ICONS,
  type HarnessSvgDefinition,
  type HarnessSvgElement,
} from "./harness-icons";

export interface HarnessIconProps {
  readonly iconId?: HarnessIconId | string | null | undefined;
  readonly harness?: string | null | undefined;
  readonly size?: number | undefined;
  readonly className?: string | undefined;
}

function resolveIconId(
  iconId: HarnessIconId | string | null | undefined,
  harness: string | null | undefined,
): HarnessIconId {
  if (typeof iconId === "string" && isHarnessIconId(iconId)) {
    return iconId;
  }
  const fromIconId = resolveHarnessIconId(iconId);
  if (fromIconId !== null) {
    return fromIconId;
  }
  const fromHarness = resolveHarnessIconId(harness);
  if (fromHarness !== null) {
    return fromHarness;
  }
  return "custom";
}

export function renderHarnessSvgElement(
  element: HarnessSvgElement,
  key: number,
): ReactNode {
  switch (element.tag) {
    case "path":
      return (
        <path
          key={key}
          d={element.d}
          fill={element.fill}
          fillRule={element.fillRule}
          clipRule={element.clipRule}
          stroke={element.stroke}
          strokeWidth={element.strokeWidth}
          strokeLinecap={element.strokeLinecap}
          strokeLinejoin={element.strokeLinejoin}
          opacity={element.opacity}
          strokeOpacity={element.strokeOpacity}
          transform={element.transform}
        />
      );
    case "circle":
      return (
        <circle
          key={key}
          cx={element.cx}
          cy={element.cy}
          r={element.r}
          fill={element.fill}
          stroke={element.stroke}
          strokeWidth={element.strokeWidth}
          opacity={element.opacity}
        />
      );
    case "rect":
      return (
        <rect
          key={key}
          x={element.x}
          y={element.y}
          width={element.width}
          height={element.height}
          rx={element.rx}
          ry={element.ry}
          fill={element.fill}
          stroke={element.stroke}
          strokeWidth={element.strokeWidth}
          opacity={element.opacity}
        />
      );
    case "line":
      return (
        <line
          key={key}
          x1={element.x1}
          y1={element.y1}
          x2={element.x2}
          y2={element.y2}
          stroke={element.stroke}
          strokeWidth={element.strokeWidth}
          strokeLinecap={element.strokeLinecap}
          strokeOpacity={element.strokeOpacity}
        />
      );
    case "polygon":
      return (
        <polygon
          key={key}
          points={element.points}
          fill={element.fill}
          stroke={element.stroke}
          strokeWidth={element.strokeWidth}
        />
      );
    default: {
      const unhandled: never = element;
      return unhandled;
    }
  }
}

export function HarnessIcon({
  iconId,
  harness,
  size,
  className,
}: HarnessIconProps) {
  const resolvedId = resolveIconId(iconId, harness);
  const definition: HarnessSvgDefinition = HARNESS_ICONS[resolvedId];
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={definition.viewBox}
      width={size}
      height={size}
      fill={definition.fill ?? "currentColor"}
      fillRule={definition.fillRule}
      aria-hidden="true"
      focusable="false"
      data-harness-icon={resolvedId}
      className={cn("inline-block shrink-0", className)}
    >
      {definition.elements.map((element, index) =>
        renderHarnessSvgElement(element, index),
      )}
    </svg>
  );
}
