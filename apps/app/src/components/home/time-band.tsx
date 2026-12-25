"use client";

import { cn } from "@nech/ui";
import * as React from "react";
import type { BandTick, BandState, TimeBand } from "../../lib/time-band";
import { placeLabels } from "../../lib/time-band";

const LABEL_FONT_SIZE = 12;
const MANY_ROUNDS = 4;
const HALO =
  "stroke-canvas [[data-current=true]_&]:stroke-transparent [[data-slot=list-row]:hover_&]:stroke-transparent";

const STATE_TEXT: Readonly<Record<BandState, string>> = {
  need: "text-state-moving",
  moving: "text-state-moving",
  silent: "text-state-quiet",
  done: "text-state-done",
};

const percent = (place: number) => `${(place * 100).toFixed(3)}%`;

let pen: CanvasRenderingContext2D | null | undefined;
function measureLabel(text: string): number {
  if (pen === undefined) {
    pen = document.createElement("canvas").getContext("2d");
    if (pen !== null)
      pen.font = `${LABEL_FONT_SIZE}px ${getComputedStyle(document.body).fontFamily}`;
  }
  return pen?.measureText(text).width ?? text.length * LABEL_FONT_SIZE * 0.6;
}

function sizeOfPoint(rounds: number): number {
  if (rounds >= MANY_ROUNDS) return 5;
  return rounds > 1 ? 4 : 3;
}

export function TimeBandLine({
  band,
  state,
  width,
  isOneLine,
}: {
  readonly band: TimeBand;
  readonly state: BandState;
  readonly width: number;
  readonly isOneLine: boolean;
}): React.JSX.Element {
  const labels = React.useMemo(
    () => placeLabels(band, width, measureLabel),
    [band, width],
  );
  const height = isOneLine ? 36 : 52;
  const lineY = isOneLine ? 26 : 35;
  const labelY = isOneLine ? 14 : 22;
  const needsPerson = state === "need";
  const points = band.points.filter(
    ({ place }) => !needsPerson || width - place * width >= 10,
  );
  return (
    <svg
      aria-hidden="true"
      data-testid="time-band"
      data-band-state={state}
      width={width}
      height={height}
      className={cn("block shrink-0 overflow-visible", STATE_TEXT[state])}
    >
      {band.lines.map(({ from, to, form, tone }) => (
        <line
          key={`${from}-${to}-${tone}`}
          data-line={form}
          x1={percent(from)}
          x2={percent(to)}
          y1={lineY}
          y2={lineY}
          stroke="currentColor"
          strokeWidth={form === "dashed" ? 1.5 : 2}
          strokeDasharray={form === "dashed" ? "3 3" : undefined}
          className={tone === "state" ? undefined : "text-state-quiet"}
        />
      ))}
      {band.lastReport === null || needsPerson ? null : (
        <line
          x1={percent(band.lastReport)}
          x2={percent(band.lastReport)}
          y1={lineY - 4}
          y2={lineY + 4}
          stroke="currentColor"
          strokeWidth={2}
        />
      )}
      {points.map(({ place, atMs, rounds }) => (
        <circle
          key={atMs}
          cx={percent(place)}
          cy={lineY}
          r={sizeOfPoint(rounds)}
          fill="currentColor"
          strokeWidth={1.5}
          className={HALO}
        />
      ))}
      {needsPerson ? (
        <svg x="100%" y={lineY} className="overflow-visible">
          <path
            d="M0 -6.5 6.5 0 0 6.5 -6.5 0Z"
            strokeWidth={3}
            paintOrder="stroke"
            className={cn("fill-state-need", HALO)}
          />
        </svg>
      ) : null}
      {band.earlier === null ? null : (
        <text x={0} y={labelY} fontSize={LABEL_FONT_SIZE} className="fill-ink">
          {band.earlier}
        </text>
      )}
      {labels.map(({ text, x, isLast }) => (
        <text
          key={`${text}-${x}`}
          x={x}
          y={labelY}
          fontSize={LABEL_FONT_SIZE}
          strokeWidth={3}
          paintOrder="stroke"
          className={cn(HALO, isLast ? "fill-ink" : "fill-ink-muted")}
        >
          {text}
        </text>
      ))}
    </svg>
  );
}

export function BandHours({
  ticks,
}: {
  readonly ticks: readonly BandTick[];
}): React.JSX.Element {
  return (
    <>
      {ticks.map(({ place }) => (
        <i
          key={place}
          style={{ left: percent(place) }}
          className="absolute inset-y-0 w-px bg-edge"
        />
      ))}
      <i className="absolute inset-y-0 left-full w-px bg-ink-secondary" />
    </>
  );
}

export function BandScale({
  ticks,
  nowText,
  width,
}: {
  readonly ticks: readonly BandTick[];
  readonly nowText: string;
  readonly width: number;
}): React.JSX.Element {
  const isFarFromNow = ({ place }: BandTick) => (1 - place) * width > 52;
  const isInside = ({ place }: BandTick) => place * width > 20;
  return (
    <>
      {ticks
        .filter((tick) => isFarFromNow(tick) && isInside(tick))
        .map(({ place, text }) => (
          <span
            key={place}
            style={{ left: percent(place) }}
            className="absolute top-1/2 -translate-1/2 whitespace-nowrap tabular-nums"
          >
            {text}
          </span>
        ))}
      <span className="absolute top-1/2 left-full -translate-1/2 whitespace-nowrap font-semibold tabular-nums text-ink">
        {nowText}
      </span>
    </>
  );
}
