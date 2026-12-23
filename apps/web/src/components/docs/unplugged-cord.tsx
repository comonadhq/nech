import { createRope, pointAt, ropeToSvgPath, settleRope } from "../../lib/rope";
import { BRASS, PLUG_BODY, PLUG_EDGE } from "../marketing/cord-plug";
import { CORD_STRANDS } from "./cord-strands";

const AREA = { width: 1440, height: 340 };
const CORD_WIDTH = 24;
const SOCKET = { x: 560, y: 96 };

const ROPE = settleRope(
  createRope({ x: 1500, y: -30 }, { x: 676, y: 158 }, 1010),
);
const CORD_PATH = ropeToSvgPath(ROPE);
const TIP = pointAt(ROPE, 1);
const NECK = pointAt(ROPE, 0.96);
const PLUG_ANGLE = (Math.atan2(TIP.y - NECK.y, TIP.x - NECK.x) * 180) / Math.PI;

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

function Plug() {
  return (
    <g
      transform={`translate(${TIP.x.toFixed(1)} ${TIP.y.toFixed(1)}) rotate(${PLUG_ANGLE.toFixed(1)}) scale(${CORD_WIDTH})`}
    >
      <rect x={-0.1} y={-0.26} width={0.9} height={0.52} fill={BRASS} />
      <PlugPart shape={PLUG_EDGE} className="docs-plug-edge" />
      <PlugPart shape={PLUG_BODY} className="docs-plug-body" />
    </g>
  );
}

function OpenSocket() {
  return (
    <g>
      <circle cx={SOCKET.x} cy={SOCKET.y} r={46} fill="#a37a35" />
      <circle cx={SOCKET.x} cy={SOCKET.y} r={41} fill="#e0b764" />
      <circle cx={SOCKET.x} cy={SOCKET.y} r={31} fill="#8d6a2e" />
      <circle cx={SOCKET.x} cy={SOCKET.y} r={26} fill="#0c0605" />
    </g>
  );
}

export function UnpluggedCord() {
  return (
    <svg
      viewBox={`0 0 ${AREA.width} ${AREA.height}`}
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
      className="docs-unplugged docs-cord-signal"
    >
      <OpenSocket />
      {CORD_STRANDS.map((strand) => (
        <path key={strand} d={CORD_PATH} className={strand} />
      ))}
      <Plug />
    </svg>
  );
}
