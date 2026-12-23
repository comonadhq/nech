import type { HarnessIconId } from "@nech/contracts";
import { ACP_REGISTRY_HARNESS_ICONS } from "./acp-registry";
import { MARKET_HARNESS_ICONS } from "./market-icons";
import type { HarnessSvgDefinition } from "./types";

export type { HarnessSvgDefinition, HarnessSvgElement } from "./types";

export const HARNESS_ICONS = {
  ...ACP_REGISTRY_HARNESS_ICONS,
  ...MARKET_HARNESS_ICONS,
} as const satisfies Readonly<Record<HarnessIconId, HarnessSvgDefinition>>;
