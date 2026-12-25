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

const SOCKET = { x: 46, y: 52 };

function PluggedEnd({ className }: { readonly className: string }) {
  return (
    <svg viewBox="0 0 156 156" className={`note-cord-end ${className}`}>
      <BrassSocket center={SOCKET} radius={SOCKET.x} />
      <g className="note-cord-plug">
        <CordPlug tip={SOCKET} angle={197.4} width={24} />
      </g>
    </svg>
  );
}

export function PluggedCord({
  curve,
  ends,
}: {
  readonly curve: string;
  readonly ends: readonly string[];
}) {
  return (
    <div aria-hidden="true" className="note-cord docs-cord-cobalt">
      <svg
        viewBox="0 0 1000 156"
        preserveAspectRatio="none"
        className="note-cord-line"
      >
        <CordPath d={curve} />
      </svg>
      {ends.map((end) => (
        <PluggedEnd key={end} className={end} />
      ))}
    </div>
  );
}
