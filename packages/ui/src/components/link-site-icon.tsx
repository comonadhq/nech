import {
  isHarnessIconId,
  isSiteIconId,
  resolveLinkIconId,
  type LinkIconId,
} from "@nech/contracts";
import { cn } from "../lib/cn";
import { renderHarnessSvgElement } from "./harness-icon";
import {
  brandInk,
  getBrandIconTheme,
  HARNESS_ICONS,
  SITE_ICONS,
  type HarnessSvgDefinition,
} from "./harness-icons";

export interface LinkSiteIconProps {
  readonly href: string;
  readonly surface?: "member" | "guest" | undefined;
  readonly colorMode?: "brand" | "monochrome" | undefined;
  readonly size?: number | undefined;
  readonly className?: string | undefined;
}

function resolveDefinition(id: LinkIconId): HarnessSvgDefinition {
  if (isSiteIconId(id)) {
    return SITE_ICONS[id];
  }
  if (isHarnessIconId(id)) {
    return HARNESS_ICONS[id];
  }
  return SITE_ICONS.globe;
}

export function LinkSiteIcon({
  href,
  surface = "member",
  colorMode = "monochrome",
  size,
  className,
}: LinkSiteIconProps) {
  const effectiveColorMode = surface === "guest" ? "monochrome" : colorMode;
  const resolvedId: LinkIconId =
    surface === "guest"
      ? /^mailto:/i.test(href.trim())
        ? "mail"
        : "globe"
      : resolveLinkIconId(href);
  const definition = resolveDefinition(resolvedId);
  const inlineStyle =
    effectiveColorMode === "brand"
      ? { color: brandInk(getBrandIconTheme(resolvedId).inlineFg) }
      : undefined;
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
      data-link-icon={resolvedId}
      data-color-mode={effectiveColorMode}
      data-surface={surface}
      style={inlineStyle}
      className={cn("inline-block shrink-0", className)}
    >
      {definition.elements.map((element, index) =>
        renderHarnessSvgElement(element, index),
      )}
    </svg>
  );
}
