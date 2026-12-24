import { createRope, pointAt, ropeToSvgPath, settleRope } from "../../lib/rope";
import { BrassSocket, CordPath, CordPlug } from "./cord-parts";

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

export function UnpluggedCord() {
  return (
    <svg
      viewBox={`0 0 ${AREA.width} ${AREA.height}`}
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
      className="docs-unplugged docs-cord-signal"
    >
      <BrassSocket center={SOCKET} radius={46} />
      <CordPath d={CORD_PATH} />
      <CordPlug tip={TIP} angle={PLUG_ANGLE} width={CORD_WIDTH} />
    </svg>
  );
}
