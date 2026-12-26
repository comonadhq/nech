import type { ListColumn } from "@nech/ui";
import { isPhoneWidth } from "./page-width";

const USUAL_REM_PX = 16;
const ROW_EDGES_REM = 2;
const LEAD_REM = 1.75;
const AGE_REM = 3.5;
const WHO_REM = 11.75;
const ACTION_REM = 6;
const PANE_REM = 26.25;
const WIDTH_FOR_WHO_REM = 56.25;
const WIDTH_FOR_PANE_BESIDE_REM = 60;
const SCROLLBAR_PX = 11;
const BAND_UNIT_PX = 24;
const MIN_BAND_UNITS = 4;
const MAX_BAND_UNITS = 30;

export type HomeColumnId = "who" | "band" | "action";

export interface HomeLayout {
  readonly columns: readonly (ListColumn & { readonly id: HomeColumnId })[];
  readonly bandWidth: number;
  readonly hasWho: boolean;
  readonly isPhone: boolean;
}

function widthOfTitleRem(hasPane: boolean, hasWho: boolean): number {
  if (hasPane) return 19.25;
  return hasWho ? 22 : 18.5;
}

export function layoutHome(
  pageWidth: number,
  hasPane: boolean,
  remPx: number = USUAL_REM_PX,
): HomeLayout {
  const isUnderPane = hasPane && pageWidth < WIDTH_FOR_PANE_BESIDE_REM * remPx;
  const listWidth = isUnderPane
    ? 0
    : pageWidth - SCROLLBAR_PX - (hasPane ? PANE_REM * remPx : 0);
  const hasWho = !hasPane && listWidth >= WIDTH_FOR_WHO_REM * remPx;
  const who = hasWho ? WHO_REM * remPx : 0;
  const action = hasPane ? 0 : ACTION_REM * remPx;
  const free =
    listWidth -
    (ROW_EDGES_REM + LEAD_REM + AGE_REM + widthOfTitleRem(hasPane, hasWho)) *
      remPx -
    who -
    action;
  const units = Math.min(MAX_BAND_UNITS, Math.floor(free / BAND_UNIT_PX));
  const bandWidth = units < MIN_BAND_UNITS ? 0 : units * BAND_UNIT_PX;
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
    isPhone: isPhoneWidth({ px: pageWidth, remPx }),
  };
}
