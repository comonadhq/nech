import { NECH_MARK_TILE_COLOR } from "@nech/contracts";

export const CORD_COLORS = {
  signal: "#e8432e",
  marigold: "#f3ae1b",
  jade: "#12875f",
  cobalt: "#4a68ff",
  mist: "#c9d3d0",
  bone: "#f3efe8",
} as const;

export const TILE_COLORS = {
  ...CORD_COLORS,
  cobalt: NECH_MARK_TILE_COLOR,
} as const;
