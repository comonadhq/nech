import type { HarnessIconId } from "@nech/contracts";
import { ACP_REGISTRY_HARNESS_ICONS } from "./acp-registry";
import { MARKET_HARNESS_ICONS } from "./market-icons";
import type { HarnessSvgDefinition } from "./types";

export {
  BRAND_ICON_THEMES,
  brandInk,
  brandTileStyle,
  getBrandIconTheme,
  type BrandIconTheme,
} from "./brand-colors";
export { SITE_ICONS } from "./site-icons";
export type { HarnessSvgDefinition, HarnessSvgElement } from "./types";

export const HARNESS_ICONS = {
  ...ACP_REGISTRY_HARNESS_ICONS,
  ...MARKET_HARNESS_ICONS,
} as const satisfies Readonly<Record<HarnessIconId, HarnessSvgDefinition>>;
