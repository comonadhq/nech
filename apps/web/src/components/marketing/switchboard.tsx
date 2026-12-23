import {
  pointAt,
  ropeToSvgPath,
  settleRope,
  shade,
  type Rope,
} from "../../lib/rope";
import { AgentButton, JackLamp } from "./agent-picks";
import {
  BOARD_AGENTS,
  cordRoute,
  hangCord,
  SOCKETS,
  type BoardAgent,
  type BoardArea,
} from "./agents";
import { ChannelPreview } from "./channel-preview";
import { CordCanvas } from "./cord-canvas";
import { BRASS, PLUG_BODY, PLUG_EDGE } from "./cord-plug";

const DRAWN_AREA: BoardArea = { width: 804, height: 271, cordWidth: 12 };

const FINISHED_CORDS = BOARD_AGENTS.filter(({ isShown }) => isShown).map(
  (agent) => ({
    agent,
    rope: settleRope(hangCord(cordRoute(agent, agent.homeSocket, DRAWN_AREA))),
  }),
);

const JACK_FACE =
  "radial-gradient(circle, #0c0605 0 34%, #8d6a2e 36% 44%, #e0b764 46% 60%, #a37a35 62% 100%)";

interface FinishedCordProps {
  readonly agent: BoardAgent;
  readonly rope: Rope;
}

function cordWidths(...shares: readonly number[]): string {
  return shares.map((share) => `calc(var(--cord) * ${share})`).join(" ");
}

function FinishedCord({ agent, rope }: FinishedCordProps) {
  const pathId = `finished-cord-${agent.id}`;
  const href = `#${pathId}`;
  return (
    <g fill="none" strokeLinecap="round" strokeLinejoin="round">
      <defs>
        <path
          id={pathId}
          d={ropeToSvgPath(rope)}
          vectorEffect="non-scaling-stroke"
        />
      </defs>
      <use
        href={href}
        stroke={shade(agent.cord, -0.34)}
        style={{ strokeWidth: cordWidths(1) }}
      />
      <use
        href={href}
        stroke={agent.cord}
        style={{ strokeWidth: cordWidths(0.8) }}
      />
      <use
        href={href}
        stroke={shade(agent.cord, 0.42)}
        strokeLinecap="butt"
        style={{
          strokeWidth: cordWidths(0.2),
          strokeDasharray: cordWidths(0.34, 0.28),
        }}
      />
    </g>
  );
}

function FinishedPlug({ agent, rope }: FinishedCordProps) {
  const tip = pointAt(rope, 1);
  const neck = pointAt(rope, 0.96);
  const reach = Math.hypot(tip.x - neck.x, tip.y - neck.y);
  const along = (widths: number) => ({
    x: tip.x + ((tip.x - neck.x) / reach) * DRAWN_AREA.cordWidth * widths,
    y: tip.y + ((tip.y - neck.y) / reach) * DRAWN_AREA.cordWidth * widths,
  });
  const part = (from: number, to: number, thickness: number, color: string) => (
    <line
      x1={along(from).x}
      y1={along(from).y}
      x2={along(to).x}
      y2={along(to).y}
      stroke={color}
      vectorEffect="non-scaling-stroke"
      style={{ strokeWidth: cordWidths(thickness) }}
    />
  );
  const shell = ({ left, length, height }: typeof PLUG_BODY, color: string) =>
    part(left, left + length, height, color);
  return (
    <g>
      {part(0, 0.9, 0.52, BRASS)}
      {shell(PLUG_EDGE, shade(agent.cord, -0.42))}
      {shell(PLUG_BODY, agent.cord)}
    </g>
  );
}

function FinishedCords() {
  return (
    <svg
      viewBox={`0 0 ${DRAWN_AREA.width} ${DRAWN_AREA.height}`}
      preserveAspectRatio="none"
      aria-hidden="true"
      className="size-full overflow-visible"
    >
      {FINISHED_CORDS.map((cord) => (
        <FinishedCord key={cord.agent.id} {...cord} />
      ))}
      {FINISHED_CORDS.map((cord) => (
        <FinishedPlug key={cord.agent.id} {...cord} />
      ))}
    </svg>
  );
}

function JackRail() {
  return (
    <div
      aria-hidden="true"
      className="-mx-(--rail-pad) grid h-(--rail) grid-cols-6 items-center justify-items-center rounded-[1.25rem] border-t border-edge bg-surface px-(--rail-pad)"
    >
      {SOCKETS.map((socket) => (
        <span
          key={socket}
          className="relative grid size-8.5 place-items-center rounded-full sm:size-11.5"
          style={{ backgroundImage: JACK_FACE }}
        >
          <JackLamp socket={socket} />
        </span>
      ))}
    </div>
  );
}

export function Switchboard() {
  return (
    <section
      aria-label="Switchboard"
      className="px-2 pb-[clamp(4.375rem,9vw,8.75rem)] sm:px-[calc(var(--mk-gutter)-1rem)]"
    >
      <div className="marketing-bakelite grid overflow-hidden rounded-[1.625rem] [--cord:7px] [--rail-pad:0px] [--rail:4.875rem] [--tile-foot:0.625rem] [--tile:3.125rem] sm:rounded-[2rem] sm:[--cord:12px] sm:[--rail-pad:1.625rem] sm:[--rail:6.5rem] sm:[--tile-foot:1.125rem] sm:[--tile:4.75rem] lg:min-h-140 lg:grid-cols-[minmax(0,1fr)_21.25rem] lg:gap-8.5 lg:pr-8 lg:pl-11 lg:[--tile:4rem] xl:grid-cols-[minmax(0,1fr)_25.625rem] xl:[--tile:4.75rem]">
        <div
          data-cord-panel
          className="isolate px-2 pt-2.5 pb-19.5 sm:px-6 sm:pt-5.5 lg:px-0 lg:pb-0"
        >
          <div className="px-(--rail-pad)">
            <div
              role="group"
              aria-label="Plug in the agents that you use"
              className="relative z-20 grid grid-cols-6"
            >
              {BOARD_AGENTS.map((agent) => (
                <AgentButton key={agent.id} agent={agent} />
              ))}
            </div>
            <div className="relative z-10 h-30 sm:h-49">
              <CordCanvas>
                <FinishedCords />
              </CordCanvas>
            </div>
            <div className="relative">
              <JackRail />
              <p className="absolute inset-x-0 top-full pt-4 text-center text-xs text-ink-muted sm:pt-5 sm:text-[0.8125rem] [@media(scripting:none)]:hidden">
                Drag a plug into any socket, or press an agent.
              </p>
            </div>
          </div>
        </div>
        <ChannelPreview />
      </div>
    </section>
  );
}
