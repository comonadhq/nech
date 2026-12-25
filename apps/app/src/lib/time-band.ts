import { REPORT_GAP_MS, type AgentReportDto } from "@nech/contracts";
import { formatAge, formatAgo } from "./age";
import { nameStep } from "./agent-reports-model";

const HOUR_MS = 3_600_000;
const BAND_MS = 24 * HOUR_MS;
const TICK_HOURS = 6;
const LABEL_GAP = 6;
const LABEL_REACH = 8;
const WIDTH_FOR_ALL_LABELS = 160;
const SCALE_EDGE = 20;
const SCALE_LABEL_WIDTH = 52;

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
  readonly lastFromAi: number | null;
  readonly earlier: string | null;
}

export interface BandTick {
  readonly place: number;
  readonly text: string;
  readonly isMidnight: boolean;
}

export interface BandLabel {
  readonly text: string;
  readonly x: number;
  readonly isLast: boolean;
}

function placeOf(atMs: number, nowMs: number): number {
  return Math.min(1, Math.max(0, 1 - (nowMs - atMs) / BAND_MS));
}

interface Span {
  readonly fromMs: number;
  readonly toMs: number;
}

function readSilences({ silences }: BandHistory): readonly Span[] {
  return silences.map(({ from, to }) => ({
    fromMs: Date.parse(from),
    toMs: Date.parse(to),
  }));
}

function findKnownSpan(history: BandHistory): Span | null {
  const { steps, lastFromAiAt, isComplete } = history;
  const knownSteps = isComplete ? steps : steps.slice(1);
  const times = [
    ...knownSteps.flatMap(({ firstAt, lastAt }) => [firstAt, lastAt]),
    ...(lastFromAiAt === null ? [] : [lastFromAiAt]),
  ].map((time) => Date.parse(time));
  for (const { fromMs, toMs } of readSilences(history))
    times.push(fromMs, toMs);
  return times.length === 0
    ? null
    : { fromMs: Math.min(...times), toMs: Math.max(...times) };
}

function isSilentNow(
  state: BandState,
  knownToMs: number | null,
  nowMs: number,
): boolean {
  return (
    state === "silent" ||
    (state === "moving" &&
      knownToMs !== null &&
      nowMs - knownToMs >= REPORT_GAP_MS)
  );
}

export function buildTimeBand(
  history: BandHistory,
  { state, newestAt }: { readonly state: BandState; readonly newestAt: string },
  nowMs: number,
): TimeBand {
  const { steps, lastFromAiAt } = history;
  const startMs = nowMs - BAND_MS;
  const lines: BandLine[] = [];
  const draw = (
    { fromMs, toMs }: Span,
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

  const known = findKnownSpan(history);
  if (known !== null) {
    let drawnMs = known.fromMs;
    for (const silence of readSilences(history)) {
      draw({ fromMs: drawnMs, toMs: silence.fromMs }, "solid", "state");
      draw(silence, "dashed", "state");
      drawnMs = silence.toMs;
    }
    draw({ fromMs: drawnMs, toMs: known.toMs }, "solid", "state");
  }
  if (state === "need")
    draw({ fromMs: Date.parse(newestAt), toMs: nowMs }, "solid", "wait");
  if (isSilentNow(state, known?.toMs ?? null, nowMs))
    draw(
      { fromMs: known?.toMs ?? Date.parse(newestAt), toMs: nowMs },
      "dashed",
      "quiet",
    );

  const points = steps
    .flatMap(({ tag, name, rounds, firstAt, lastAt }, index): BandPoint[] => {
      const word = nameStep(tag, name);
      const at = (atMs: number) => ({ place: placeOf(atMs, nowMs), atMs });
      const last: BandPoint = {
        ...at(Date.parse(lastAt)),
        text: rounds > 1 ? `${word} ×${rounds}` : word,
        rounds,
        isLast: index === steps.length - 1,
      };
      return firstAt === lastAt
        ? [last]
        : [
            {
              ...at(Date.parse(firstAt)),
              text: null,
              rounds: 1,
              isLast: false,
            },
            last,
          ];
    })
    .filter(({ atMs }) => atMs >= startMs);
  const lastMs = lastFromAiAt === null ? null : Date.parse(lastFromAiAt);
  const lastStep = steps.at(-1);
  return {
    lines,
    points,
    lastFromAi:
      lastMs === null || lastMs < startMs ? null : placeOf(lastMs, nowMs),
    earlier:
      lastStep !== undefined && Date.parse(lastStep.lastAt) < startMs
        ? nameStep(lastStep.tag, lastStep.name)
        : null,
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
    lastFromAi: null,
    earlier: isEarlier ? text : null,
  };
}

function describeEnd(
  state: BandState,
  isSilent: boolean,
  lastMs: number | null,
  nowMs: number,
): string | null {
  if (state === "need") return "Waits for you";
  if (!isSilent) return null;
  return lastMs === null
    ? "Silent for a day"
    : `Silent for ${formatAge(nowMs - lastMs)}`;
}

export function describeTimeBand(
  history: BandHistory,
  state: BandState,
  nowMs: number,
): string {
  const { steps, lastFromAiAt, isComplete } = history;
  const silences = [...readSilences(history)];
  const words: string[] = [];
  const tellSilencesUntil = (untilMs: number) => {
    while (silences[0] !== undefined && silences[0].fromMs < untilMs) {
      const [{ fromMs, toMs }] = silences;
      words.push(`Then the AI was silent for ${formatAge(toMs - fromMs)}`);
      silences.shift();
    }
  };
  for (const [index, step] of steps.entries()) {
    if (index === 1 && !isComplete) words.push("Older steps are not shown");
    tellSilencesUntil(Date.parse(step.firstAt));
    const count = step.rounds > 1 ? `, ${step.rounds} times,` : "";
    words.push(
      `${nameStep(step.tag, step.name)}${count} ${formatAgo(nowMs - Date.parse(step.lastAt))}`,
    );
  }
  if (steps.length === 1 && !isComplete)
    words.push("Older steps are not shown");
  tellSilencesUntil(nowMs);
  const lastMs = lastFromAiAt === null ? null : Date.parse(lastFromAiAt);
  const lastStep = steps.at(-1);
  const isSilent = isSilentNow(
    state,
    findKnownSpan(history)?.toMs ?? null,
    nowMs,
  );
  if (
    lastMs !== null &&
    !isSilent &&
    lastStep !== undefined &&
    lastMs > Date.parse(lastStep.lastAt)
  )
    words.push(`Last message ${formatAgo(nowMs - lastMs)}`);
  const end = describeEnd(state, isSilent, lastMs, nowMs);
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
  const today = new Date(nowMs);
  for (let daysAgo = 0; daysAgo <= 1; daysAgo += 1)
    for (let hour = 24 - TICK_HOURS; hour >= 0; hour -= TICK_HOURS) {
      const at = new Date(
        today.getFullYear(),
        today.getMonth(),
        today.getDate() - daysAgo,
        hour,
      );
      const atMs = at.getTime();
      if (atMs > nowMs || atMs <= nowMs - BAND_MS) continue;
      const isMidnight = hour === 0;
      const day = isMidnight
        ? `${new Intl.DateTimeFormat("en-GB", { weekday: "short" }).format(at)} `
        : "";
      ticks.push({
        place: placeOf(atMs, nowMs),
        text: `${day}${formatClock(atMs)}`,
        isMidnight,
      });
    }
  return ticks;
}

export function pickScaleTicks(
  ticks: readonly BandTick[],
  width: number,
): readonly BandTick[] {
  const picked: BandTick[] = [];
  const isFree = ({ place }: BandTick) =>
    place * width > SCALE_EDGE &&
    [1, ...picked.map((tick) => tick.place)].every(
      (other) => Math.abs(other - place) * width >= SCALE_LABEL_WIDTH,
    );
  const midnightFirst = [...ticks].sort(
    (a, b) => Number(b.isMidnight) - Number(a.isMidnight),
  );
  for (const tick of midnightFirst) if (isFree(tick)) picked.push(tick);
  return picked;
}
