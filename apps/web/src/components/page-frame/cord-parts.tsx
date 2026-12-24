import type { Point } from "../../lib/rope";
import { CORD_STRANDS } from "../docs/cord-strands";
import { BRASS, PLUG_BODY, PLUG_EDGE } from "../marketing/cord-plug";

function PlugPart({
  shape: { left, top, length, height, radius },
  className,
}: {
  readonly shape: typeof PLUG_BODY;
  readonly className: string;
}) {
  return (
    <rect
      x={left}
      y={top}
      width={length}
      height={height}
      rx={radius}
      className={className}
    />
  );
}

export function CordPlug({
  tip,
  angle,
  width,
}: {
  readonly tip: Point;
  readonly angle: number;
  readonly width: number;
}) {
  return (
    <g
      transform={`translate(${tip.x.toFixed(1)} ${tip.y.toFixed(1)}) rotate(${angle.toFixed(1)}) scale(${width})`}
    >
      <rect x={-0.1} y={-0.26} width={0.9} height={0.52} fill={BRASS} />
      <PlugPart shape={PLUG_EDGE} className="docs-plug-edge" />
      <PlugPart shape={PLUG_BODY} className="docs-plug-body" />
    </g>
  );
}

export function BrassSocket({
  center: { x, y },
  radius,
}: {
  readonly center: Point;
  readonly radius: number;
}) {
  return (
    <g transform={`translate(${x} ${y}) scale(${radius / 46})`}>
      <circle r={46} fill="#a37a35" />
      <circle r={41} fill="#e0b764" />
      <circle r={31} fill="#8d6a2e" />
      <circle r={26} fill="#0c0605" />
    </g>
  );
}

export function CordPath({ d }: { readonly d: string }) {
  return CORD_STRANDS.map((strand) => (
    <path key={strand} d={d} className={strand} />
  ));
}

const HANG_WIDTH = 576;
const RISE_WIDTH = 524;
const SOCKET = { x: 46, y: 52 };

interface CordEnd {
  readonly height: number;
  readonly hang: string;
  readonly tip: Point;
  readonly angle: number;
}

function HangingEnd({
  height,
  hang,
  tip,
  angle,
  className,
}: CordEnd & { readonly className: string }) {
  return (
    <svg viewBox={`0 0 ${HANG_WIDTH} ${height}`} className={className}>
      <BrassSocket center={SOCKET} radius={46} />
      <CordPath d={hang} />
      <CordPlug tip={tip} angle={angle} width={24} />
    </svg>
  );
}

export function HangingCord({
  look,
  rise,
  ...end
}: CordEnd & {
  readonly look: string;
  readonly rise: string;
}) {
  return (
    <div aria-hidden="true" className={`note-cord ${look}`}>
      <svg
        viewBox={`${HANG_WIDTH} 0 ${RISE_WIDTH} ${end.height}`}
        preserveAspectRatio="none"
        className="note-cord-rise"
      >
        <CordPath d={rise} />
      </svg>
      <HangingEnd {...end} className="note-cord-hang" />
    </div>
  );
}

export const PLUGGED_END = {
  height: 156,
  hang: "M577 134H576C380 134 190 97 46 52",
  tip: { x: 46, y: 52 },
  angle: 197.4,
} as const satisfies CordEnd;

export function JoiningCord({ look }: { readonly look: string }) {
  return (
    <div aria-hidden="true" className={`note-cord ${look}`}>
      <svg
        viewBox={`0 0 1 ${PLUGGED_END.height}`}
        preserveAspectRatio="none"
        className="note-cord-rise"
      >
        <CordPath d="M0 134H1" />
      </svg>
      <HangingEnd {...PLUGGED_END} className="note-cord-hang" />
      <HangingEnd
        {...PLUGGED_END}
        className="note-cord-hang note-cord-other-end"
      />
    </div>
  );
}
