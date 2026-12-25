import type { ListColumn } from "@nech/ui";

const ROW_EDGES = 32;
const LEAD = 28;
const AGE = 56;
const WHO = 188;
const ACTION = 96;
const BAND_UNIT = 24;
const MIN_BAND_UNITS = 4;
const MAX_BAND_UNITS = 30;
const WIDTH_FOR_WHO = 900;
const WIDTH_FOR_PANE_BESIDE = 960;
const WIDTH_ABOVE_PHONE = 512;
const PANE = 420;
const SCROLLBAR = 11;

export type HomeColumnId = "who" | "band" | "action";

export interface HomeLayout {
  readonly columns: readonly (ListColumn & { readonly id: HomeColumnId })[];
  readonly bandWidth: number;
  readonly hasWho: boolean;
  readonly isPhone: boolean;
}

function widthOfTitle(hasPane: boolean, hasWho: boolean): number {
  if (hasPane) return 308;
  return hasWho ? 352 : 296;
}

export function layoutHome(pageWidth: number, hasPane: boolean): HomeLayout {
  const isUnderPane = hasPane && pageWidth < WIDTH_FOR_PANE_BESIDE;
  const listWidth = isUnderPane
    ? 0
    : pageWidth - SCROLLBAR - (hasPane ? PANE : 0);
  const hasWho = !hasPane && listWidth >= WIDTH_FOR_WHO;
  const who = hasWho ? WHO : 0;
  const action = hasPane ? 0 : ACTION;
  const free =
    listWidth -
    ROW_EDGES -
    LEAD -
    AGE -
    who -
    action -
    widthOfTitle(hasPane, hasWho);
  const units = Math.min(MAX_BAND_UNITS, Math.floor(free / BAND_UNIT));
  const bandWidth = units < MIN_BAND_UNITS ? 0 : units * BAND_UNIT;
  const column = (id: HomeColumnId, label: string, width: number) => ({
    id,
    label,
    width: `${width}px`,
    from: "compact" as const,
    ...(id === "band" ? { isPlot: true } : {}),
  });
  return {
    columns: [
      ...(hasWho ? [column("who", "", who)] : []),
      ...(bandWidth === 0 ? [] : [column("band", "", bandWidth)]),
      ...(action === 0 ? [] : [column("action", "", action)]),
    ],
    bandWidth,
    hasWho,
    isPhone: pageWidth < WIDTH_ABOVE_PHONE,
  };
}
