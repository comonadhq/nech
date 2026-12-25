import { REPORT_GAP_MS, type AgentReportDto } from "@nech/contracts";
import { formatAge } from "./age";
import { nameStep } from "./agent-reports-model";

const HOUR_MS = 3_600_000;
const BAND_MS = 24 * HOUR_MS;
const TICK_HOURS = 6;
const LABEL_GAP = 6;
const LABEL_REACH = 8;
const WIDTH_FOR_ALL_LABELS = 160;

export type BandHistory = NonNullable<AgentReportDto["history"]>;
export type BandState = "need" | "moving" | "silent" | "done";

export interface BandLine {
  readonly from: number;
  readonly to: number;
  readonly form: "solid" | "dashed";
  readonly tone: "state" | "wait" | "quiet";
}

export interface BandPoint {
  readonly place: number;
  readonly atMs: number;
  readonly text: string | null;
  readonly rounds: number;
  readonly isLast: boolean;
}

export interface TimeBand {
  readonly lines: readonly BandLine[];
  readonly points: readonly BandPoint[];
  readonly lastReport: number | null;
  readonly earlier: string | null;
}

export interface BandTick {
  readonly place: number;
  readonly text: string;
}

export interface BandLabel {
  readonly text: string;
  readonly x: number;
  readonly isLast: boolean;
}

function placeOf(atMs: number, nowMs: number): number {
  return Math.min(1, Math.max(0, 1 - (nowMs - atMs) / BAND_MS));
}

function formOf(fromMs: number, toMs: number): BandLine["form"] {
  return toMs - fromMs >= REPORT_GAP_MS ? "dashed" : "solid";
}

export function buildTimeBand(
  { steps, lastReportAt, isComplete }: BandHistory,
  state: BandState,
  nowMs: number,
): TimeBand {
  const startMs = nowMs - BAND_MS;
  const lines: BandLine[] = [];
  const points: BandPoint[] = [];
  const draw = (
    fromMs: number,
    toMs: number,
    form: BandLine["form"],
    tone: BandLine["tone"],
  ) => {
    if (toMs > startMs && toMs > fromMs)
      lines.push({
        from: placeOf(fromMs, nowMs),
        to: placeOf(toMs, nowMs),
        form,
        tone,
      });
  };
  const mark = (
    atMs: number,
    text: string | null,
    rounds: number,
    isLast: boolean,
  ) => {
    if (atMs >= startMs)
      points.push({ place: placeOf(atMs, nowMs), atMs, text, rounds, isLast });
  };

  let endMs: number | null = null;
  steps.forEach(({ tag, name, rounds, firstAt, lastAt, hasGap }, index) => {
    const firstMs = Date.parse(firstAt);
    const lastMs = Date.parse(lastAt);
    const word = nameStep(tag, name);
    const mayMissReports = index === 1 && !isComplete;
    if (endMs !== null && !mayMissReports)
      draw(endMs, firstMs, formOf(endMs, firstMs), "state");
    draw(firstMs, lastMs, hasGap ? "dashed" : "solid", "state");
    if (lastMs > firstMs) mark(firstMs, null, 1, false);
    mark(
      lastMs,
      rounds > 1 ? `${word} ×${rounds}` : word,
      rounds,
      index === steps.length - 1,
    );
    endMs = lastMs;
  });

  const lastMs = lastReportAt === null ? null : Date.parse(lastReportAt);
  if (endMs !== null && lastMs !== null)
    draw(endMs, lastMs, formOf(endMs, lastMs), "state");
  const stillMs = lastMs ?? endMs;
  if (stillMs !== null && state === "need")
    draw(stillMs, nowMs, "solid", "wait");
  if (stillMs !== null && state === "silent")
    draw(stillMs, nowMs, "dashed", "quiet");

  const last = steps.at(-1);
  const isLastEarlier = last !== undefined && Date.parse(last.lastAt) < startMs;
  return {
    lines,
    points,
    lastReport:
      lastMs === null || lastMs < startMs ? null : placeOf(lastMs, nowMs),
    earlier: isLastEarlier ? nameStep(last.tag, last.name) : null,
  };
}

export function buildItemBand(
  newestAt: string,
  text: string,
  nowMs: number,
): TimeBand {
  const atMs = Date.parse(newestAt);
  const place = placeOf(atMs, nowMs);
  const isEarlier = atMs < nowMs - BAND_MS;
  return {
    lines: [{ from: place, to: 1, form: "solid", tone: "wait" }],
    points: isEarlier ? [] : [{ place, atMs, text, rounds: 1, isLast: true }],
    lastReport: null,
    earlier: isEarlier ? text : null,
  };
}

function describeEnd(
  state: BandState,
  lastMs: number | null,
  nowMs: number,
): string | null {
  switch (state) {
    case "need":
      return "Waits for you";
    case "silent":
      return lastMs === null
        ? "No report for a day"
        : `No report for ${formatAge(nowMs - lastMs)}`;
    case "moving":
    case "done":
      return null;
    default: {
      const unhandled: never = state;
      return unhandled;
    }
  }
}

export function describeTimeBand(
  { steps, lastReportAt, isComplete }: BandHistory,
  state: BandState,
  nowMs: number,
): string {
  const words = steps.flatMap(
    ({ tag, name, rounds, firstAt, lastAt }, index) => {
      const lastMs = Date.parse(lastAt);
      const previous = steps[index - 1];
      const silenceMs =
        previous === undefined
          ? 0
          : Date.parse(firstAt) - Date.parse(previous.lastAt);
      const count = rounds > 1 ? `, ${rounds} times,` : "";
      return [
        ...(index === 1 && !isComplete
          ? ["Older steps are not shown"]
          : silenceMs >= REPORT_GAP_MS
            ? [`Then nothing for ${formatAge(silenceMs)}`]
            : []),
        `${nameStep(tag, name)}${count} ${formatAge(nowMs - lastMs)} ago`,
      ];
    },
  );
  const end = describeEnd(
    state,
    lastReportAt === null ? null : Date.parse(lastReportAt),
    nowMs,
  );
  return [...words, ...(end === null ? [] : [end])].join(". ");
}

export function placeLabels(
  { points }: Pick<TimeBand, "points">,
  width: number,
  measure: (text: string) => number,
): readonly BandLabel[] {
  const taken: (readonly [from: number, to: number])[] = [];
  const isFree = (from: number, to: number) =>
    from >= 0 &&
    to <= width - LABEL_GAP &&
    taken.every(([a, b]) => to + LABEL_GAP <= a || from >= b + LABEL_GAP);
  const inOrder = [...points]
    .reverse()
    .sort(
      (a, b) =>
        Number(b.isLast) - Number(a.isLast) ||
        Number(b.rounds > 1) - Number(a.rounds > 1),
    );
  const candidates =
    width < WIDTH_FOR_ALL_LABELS
      ? inOrder.filter(({ isLast }) => isLast)
      : inOrder;
  return candidates.flatMap(({ place, text, isLast }) => {
    if (text === null) return [];
    const x = place * width;
    const size = measure(text);
    const nextTaken = Math.min(
      width,
      ...taken.map(([from]) => from).filter((from) => from > x - LABEL_REACH),
    );
    const left = [x - 3, x + 3 - size, nextTaken - LABEL_GAP - size].find(
      (from) =>
        x >= from - LABEL_REACH &&
        x <= from + size + LABEL_REACH &&
        isFree(from, from + size),
    );
    if (left === undefined) return [];
    taken.push([left, left + size]);
    return [{ text, x: Math.round(left), isLast }];
  });
}

export function formatClock(atMs: number): string {
  const at = new Date(atMs);
  return [at.getHours(), at.getMinutes()]
    .map((part) => String(part).padStart(2, "0"))
    .join(":");
}

export function listTicks(nowMs: number): readonly BandTick[] {
  const ticks: BandTick[] = [];
  const at = new Date(nowMs);
  at.setHours(Math.floor(at.getHours() / TICK_HOURS) * TICK_HOURS, 0, 0, 0);
  while (at.getTime() > nowMs - BAND_MS) {
    const day =
      at.getHours() === 0
        ? `${new Intl.DateTimeFormat("en-GB", { weekday: "short" }).format(at)} `
        : "";
    ticks.push({
      place: placeOf(at.getTime(), nowMs),
      text: `${day}${formatClock(at.getTime())}`,
    });
    at.setHours(at.getHours() - TICK_HOURS);
  }
  return ticks;
}
