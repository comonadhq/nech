import {
  isAgentPresetSlug,
  type AgentPresetSlug,
  type ShareImageId,
  type ShareSceneId,
} from "@nech/contracts";
import { HarnessIcon } from "@nech/ui";
import type { ReactNode } from "react";
import { AGENT_CORDS } from "../components/docs/agent-tile";
import { drawPlug } from "../components/marketing/cord-plug";
import { CORD_COLORS, TILE_COLORS } from "./cord-colors";
import type { PageSceneId } from "./public-page/page-share";
import {
  createRope,
  drawWovenCord,
  pointAt,
  ropeToSvgPath,
  settleRope,
  type CordStyle,
  type Point,
  type Rope,
} from "./rope";
import { createSvgPen, type SvgPen, type SvgShape } from "./svg-pen";

type AgentCord = (typeof AGENT_CORDS)[AgentPresetSlug];

interface Cord {
  readonly rope: Rope;
  readonly style: CordStyle;
}

const INK = "#1d1311";
const WHITE = "#ffffff";
const SHADOW = "#080302";
const LIGHT_CORDS: ReadonlySet<AgentCord> = new Set([
  "marigold",
  "mist",
  "bone",
]);
const SOCKET_RINGS = [
  ["#a37a35", 1],
  ["#e0b764", 0.89],
  ["#8d6a2e", 0.67],
  ["#0c0605", 0.56],
] as const;

function hang(start: Point, end: Point, length: number): Rope {
  return settleRope(createRope(start, end, length));
}

function pullTight(start: Point, end: Point): Rope {
  return createRope(start, end, Math.hypot(end.x - start.x, end.y - start.y));
}

function turnOver(rope: Rope, height: number): Rope {
  const flip = ({ x, y }: Point) => ({ x, y: height - y });
  return {
    ...rope,
    start: flip(rope.start),
    end: flip(rope.end),
    nodes: rope.nodes.map((node) => ({ ...node, ...flip(node) })),
  };
}

function turnRound(rope: Rope): Rope {
  return {
    ...rope,
    start: rope.end,
    end: rope.start,
    nodes: rope.nodes.toReversed(),
  };
}

function cutBehindPlug(rope: Rope, width: number): Rope {
  const share = 1 - (width * 1.5) / rope.length;
  const lastIndex = rope.nodes.length - 1;
  return {
    ...rope,
    end: pointAt(rope, share),
    length: rope.length * share,
    nodes: rope.nodes.map((node, index) => ({
      ...node,
      ...pointAt(rope, (index / lastIndex) * share),
    })),
  };
}

function drawn(draw: (pen: SvgPen) => void): readonly SvgShape[] {
  const pen = createSvgPen();
  draw(pen);
  return pen.shapes;
}

function paths(shapes: readonly SvgShape[]): ReactNode {
  return shapes.map((shape, index) => <path key={index} {...shape} />);
}

function threads({ rope, style }: Cord): readonly SvgShape[] {
  return drawn((pen) => drawWovenCord(pen, rope, style));
}

function silhouette({ rope, style }: Cord): SvgShape {
  return {
    d: ropeToSvgPath(rope),
    fill: "none",
    stroke: SHADOW,
    strokeWidth: style.width * 1.15,
    strokeLinecap: "round",
    strokeLinejoin: "round",
  };
}

function shadow(width: number, shapes: readonly SvgShape[]): ReactNode {
  return (
    <g
      key="shadow"
      opacity={0.22}
      transform={`translate(${width * 0.35} ${width * 0.95})`}
    >
      {paths(shapes)}
    </g>
  );
}

function cordOf(color: AgentCord, width: number, rope: Rope): Cord {
  return { rope, style: { color: CORD_COLORS[color], width } };
}

function looseCord(color: AgentCord, width: number, rope: Rope): ReactNode {
  const cord = cordOf(color, width, rope);
  return (
    <g key={color}>
      {shadow(width, [silhouette(cord)])}
      {paths(threads(cord))}
    </g>
  );
}

function cordWithPlugs(
  { rope, style }: Cord,
  pluggedEnds: readonly Rope[],
): ReactNode {
  const plugs = pluggedEnds.map((end) =>
    drawn((pen) => drawPlug(pen, end, style)),
  );
  const plugShadows = plugs.flatMap((plug) =>
    plug.slice(1).map((shape) => ({ ...shape, fill: SHADOW })),
  );
  return [
    shadow(style.width, [silhouette({ rope, style }), ...plugShadows]),
    paths([...threads({ rope, style }), ...plugs.flat()]),
  ];
}

function pluggedCord(color: AgentCord, width: number, rope: Rope): ReactNode {
  const cord = cordOf(color, width, cutBehindPlug(rope, width));
  return <g key={color}>{cordWithPlugs(cord, [rope])}</g>;
}

function joiningCord(color: AgentCord, width: number, rope: Rope): ReactNode {
  const back = turnRound(cutBehindPlug(rope, width));
  const cord = cordOf(color, width, cutBehindPlug(back, width));
  return <g key={color}>{cordWithPlugs(cord, [rope, turnRound(rope)])}</g>;
}

function socket({ x, y }: Point, radius: number): ReactNode {
  return (
    <g key={`${x} ${y}`}>
      {SOCKET_RINGS.map(([fill, share]) => (
        <circle key={fill} cx={x} cy={y} r={radius * share} fill={fill} />
      ))}
    </g>
  );
}

function crossing(): ReactNode {
  return [
    looseCord(
      "marigold",
      38,
      hang({ x: 1240, y: 60 }, { x: 640, y: 690 }, 960),
    ),
    looseCord("signal", 38, hang({ x: 880, y: -40 }, { x: 1240, y: 420 }, 760)),
    looseCord("bone", 38, hang({ x: 1050, y: -40 }, { x: 940, y: 690 }, 800)),
  ];
}

function hangingPlugs(): ReactNode {
  return [
    pluggedCord("jade", 40, pullTight({ x: 590, y: -60 }, { x: 566, y: 180 })),
    pluggedCord("bone", 40, pullTight({ x: 716, y: -60 }, { x: 706, y: 290 })),
    pluggedCord(
      "signal",
      40,
      pullTight({ x: 822, y: -60 }, { x: 846, y: 230 }),
    ),
    pluggedCord(
      "marigold",
      40,
      pullTight({ x: 1000, y: -60 }, { x: 986, y: 480 }),
    ),
    pluggedCord(
      "mist",
      40,
      pullTight({ x: 1100, y: -60 }, { x: 1126, y: 390 }),
    ),
  ];
}

function freeSocket(): ReactNode {
  const y = 270;
  return [
    ...[600, 770, 940, 1110].map((x) => socket({ x, y }, 60)),
    pluggedCord("jade", 40, pullTight({ x: 560, y: -60 }, { x: 600, y })),
    pluggedCord("signal", 40, pullTight({ x: 800, y: -60 }, { x: 770, y })),
    pluggedCord("marigold", 40, pullTight({ x: 1130, y: -60 }, { x: 1110, y })),
    pluggedCord("bone", 40, hang({ x: 1260, y: 400 }, { x: 950, y: 372 }, 560)),
  ];
}

function linkedLoops(): ReactNode {
  const width = 46;
  const yellow = cordOf(
    "marigold",
    width,
    hang({ x: 800, y: -60 }, { x: 1090, y: -60 }, 960),
  );
  const white = cordOf(
    "bone",
    width,
    turnOver(hang({ x: 880, y: -60 }, { x: 1170, y: -60 }, 960), 630),
  );
  return [
    <clipPath key="left-side" id="left-side">
      <path d="M700 0H971V630H700Z" />
    </clipPath>,
    shadow(width, [silhouette(yellow), silhouette(white)]),
    <g key="yellow">{paths(threads(yellow))}</g>,
    <g key="white">{paths(threads(white))}</g>,
    <g key="yellow-in-front" clipPath="url(#left-side)">
      {paths(threads(yellow))}
    </g>,
  ];
}

function oneCurve(): ReactNode {
  return (["jade", "marigold", "bone", "signal", "mist"] as const).map(
    (color, index) =>
      looseCord(
        color,
        38,
        hang(
          { x: 560 + index * 80, y: -60 },
          { x: 1260, y: 480 - index * 80 },
          1000 - index * 100,
        ),
      ),
  );
}

function logo(slug: AgentPresetSlug, place: Point, size: number): ReactNode {
  return [
    <symbol
      {...HarnessIcon({ harness: slug }).props}
      key="drawing"
      id="agent-logo"
      className={undefined}
    />,
    <use key="logo" href="#agent-logo" {...place} width={size} height={size} />,
  ];
}

function pluggedTile(slug: AgentPresetSlug): ReactNode {
  const cordName = AGENT_CORDS[slug];
  const ink = LIGHT_CORDS.has(cordName) ? INK : WHITE;
  const jack = { x: 1070, y: 470 };
  return [
    <rect
      key="board"
      x={760}
      y={56}
      width={600}
      height={700}
      rx={56}
      fill={INK}
    />,
    socket(jack, 60),
    pluggedCord(cordName, 40, hang({ x: 910, y: 280 }, jack, 420)),
    <rect
      key="tile"
      x={824}
      y={116}
      width={220}
      height={220}
      rx={62}
      fill={TILE_COLORS[cordName]}
    />,
    <g key="logo" style={{ color: ink }}>
      {logo(slug, { x: 872, y: 164 }, 124)}
    </g>,
  ];
}

function pluggedFromSide(): ReactNode {
  const jack = { x: 640, y: 96 };
  return [
    socket(jack, 60),
    pluggedCord("marigold", 40, hang({ x: 1270, y: -20 }, jack, 720)),
  ];
}

function joinedSockets(): ReactNode {
  const left = { x: 640, y: 96 };
  const right = { x: 1096, y: 96 };
  return [
    socket(left, 60),
    socket(right, 60),
    joiningCord("bone", 40, hang(left, right, 520)),
  ];
}

function loopIntoSocket(): ReactNode {
  const jack = { x: 1070, y: 120 };
  return [
    socket(jack, 60),
    pluggedCord("mist", 40, hang({ x: 800, y: -60 }, jack, 560)),
  ];
}

function railOfSockets(): ReactNode {
  const x = 1030;
  return [
    looseCord("jade", 40, pullTight({ x, y: -60 }, { x, y: 690 })),
    ...[120, 315, 510].map((y) => socket({ x, y }, 60)),
  ];
}

function straightCord(): ReactNode {
  const x = 1070;
  return looseCord("bone", 40, pullTight({ x, y: -60 }, { x, y: 690 }));
}

const SCENES = {
  home: crossing,
  docs: hangingPlugs,
  invite: freeSocket,
  connect: linkedLoops,
  portal: oneCurve,
} as const satisfies Record<ShareSceneId, () => ReactNode>;

export function drawShareScene(id: ShareImageId): ReactNode {
  return isAgentPresetSlug(id) ? pluggedTile(id) : SCENES[id]();
}

const PAGE_SCENES = {
  plugged: pluggedFromSide,
  joined: joinedSockets,
  looped: loopIntoSocket,
  rail: railOfSockets,
  straight: straightCord,
} as const satisfies Record<PageSceneId, () => ReactNode>;

export function drawPageScene(id: PageSceneId | AgentPresetSlug): ReactNode {
  return isAgentPresetSlug(id) ? pluggedTile(id) : PAGE_SCENES[id]();
}
