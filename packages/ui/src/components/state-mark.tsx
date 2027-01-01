import type * as React from "react";
import { cn } from "../lib/cn";

export type StateMarkState =
  | "need"
  | "moving"
  | "silent"
  | "waiting"
  | "new"
  | "done"
  | "answered"
  | "closed"
  | "failed"
  | "clear";

interface StateMarkShape {
  readonly tone: string;
  readonly shape: React.JSX.Element;
}

const RING = <circle cx="8" cy="8" r="5.5" fill="none" stroke="currentColor" />;
const CROSS = "m5.9 5.9 4.2 4.2m0-4.2-4.2 4.2";
const TICK = "m5.3 8.2 1.8 1.8 3.6-3.8";

const STATE_MARKS: Readonly<Record<StateMarkState, StateMarkShape>> = {
  need: {
    tone: cn("text-state-need"),
    shape: <path d="M8 1.6 14.4 8 8 14.4 1.6 8Z" fill="currentColor" />,
  },
  moving: {
    tone: cn("text-state-moving"),
    shape: (
      <>
        {RING}
        <path d="M8 5a3 3 0 0 1 0 6z" fill="currentColor" />
      </>
    ),
  },
  silent: {
    tone: cn("text-state-quiet"),
    shape: (
      <circle
        cx="8"
        cy="8"
        r="5.5"
        fill="none"
        stroke="currentColor"
        strokeDasharray="2.4 2.2"
      />
    ),
  },
  waiting: { tone: cn("text-state-quiet"), shape: RING },
  new: {
    tone: cn("text-state-quiet"),
    shape: <circle cx="8" cy="8" r="2.5" fill="currentColor" />,
  },
  done: {
    tone: cn("text-state-done"),
    shape: (
      <>
        <circle cx="8" cy="8" r="6.2" fill="currentColor" />
        <path
          d={TICK}
          fill="none"
          className="stroke-surface forced-colors:stroke-[Canvas]"
        />
      </>
    ),
  },
  answered: {
    tone: cn("text-state-done"),
    shape: (
      <>
        {RING}
        <path d={TICK} fill="none" stroke="currentColor" />
      </>
    ),
  },
  closed: {
    tone: cn("text-state-quiet"),
    shape: (
      <>
        {RING}
        <path d={CROSS} fill="none" stroke="currentColor" />
      </>
    ),
  },
  failed: {
    tone: cn("text-state-failed"),
    shape: (
      <>
        <circle cx="8" cy="8" r="6.2" fill="currentColor" />
        <path
          d={CROSS}
          fill="none"
          className="stroke-surface forced-colors:stroke-[Canvas]"
        />
      </>
    ),
  },
  clear: {
    tone: cn("text-state-quiet"),
    shape: (
      <path d="M8 2.6 13.4 8 8 13.4 2.6 8Z" fill="none" stroke="currentColor" />
    ),
  },
};

export interface StateMarkProps {
  readonly state: StateMarkState;
  readonly className?: string | undefined;
}

export function StateMark({
  state,
  className,
}: StateMarkProps): React.JSX.Element {
  const { tone, shape } = STATE_MARKS[state];
  return (
    <svg
      viewBox="0 0 16 16"
      aria-hidden="true"
      data-state-mark={state}
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cn(
        "h-4 w-4 shrink-0 forced-colors:text-[CanvasText]",
        tone,
        className,
      )}
    >
      {shape}
    </svg>
  );
}
