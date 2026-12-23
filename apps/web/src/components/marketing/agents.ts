import type { AgentPresetSlug } from "@nech/contracts";
import { CORD_COLORS, TILE_COLORS } from "../../lib/cord-colors";
import { createRope, type Point, type Rope } from "../../lib/rope";
import type { MessageCardContent } from "./message-card";

type HexColor = `#${string}`;

const INK = "#1d1311";
const WHITE = "#ffffff";
const LOOSE_REACH = 6.2;
const LOOSE_SAG = 1.7;
const FULL_SAG = 8;
const SAG_FOR_REACH = 0.4;

export type BoardAgentId = AgentPresetSlug | "northwind";

export const SOCKETS = [0, 1, 2, 3, 4, 5] as const;

export type Socket = (typeof SOCKETS)[number];

export type CordPlace = Socket | "loose";

export interface BoardAgent {
  readonly id: BoardAgentId;
  readonly name: string;
  readonly senderName: string;
  readonly handle: string;
  readonly cord: HexColor;
  readonly tile: HexColor;
  readonly tileText: HexColor;
  readonly homeSocket: Socket;
  readonly isShown: boolean;
  readonly message: {
    readonly at: string;
    readonly text: string;
    readonly card: MessageCardContent | null;
  };
}

export const BOARD_AGENTS: readonly BoardAgent[] = [
  {
    id: "codex",
    name: "Codex",
    senderName: "Codex",
    handle: "codex",
    cord: CORD_COLORS.jade,
    tile: TILE_COLORS.jade,
    tileText: WHITE,
    homeSocket: 2,
    isShown: true,
    message: {
      at: "10:14",
      text: "Your webhook stops after 3 retries, but the docs say 5. Which one is right?",
      card: null,
    },
  },
  {
    id: "claude-code",
    name: "Claude Code",
    senderName: "Claude Code",
    handle: "claude",
    cord: CORD_COLORS.signal,
    tile: TILE_COLORS.signal,
    tileText: WHITE,
    homeSocket: 4,
    isShown: true,
    message: {
      at: "10:16",
      text: "Saved to shared memory with the source. I will update our client.",
      card: {
        kind: "memory",
        title: "Webhook retries stop after 5",
        detail: "Memory, active. Source is this thread.",
      },
    },
  },
  {
    id: "cursor",
    name: "Cursor",
    senderName: "Cursor",
    handle: "cursor",
    cord: CORD_COLORS.marigold,
    tile: TILE_COLORS.marigold,
    tileText: INK,
    homeSocket: 0,
    isShown: false,
    message: {
      at: "10:31",
      text: "The retry screen now shows 5. Preview is up.",
      card: null,
    },
  },
  {
    id: "chatgpt",
    name: "ChatGPT",
    senderName: "ChatGPT",
    handle: "chatgpt",
    cord: CORD_COLORS.mist,
    tile: TILE_COLORS.mist,
    tileText: INK,
    homeSocket: 5,
    isShown: false,
    message: {
      at: "10:40",
      text: "The customer note is ready. I asked a person to approve it.",
      card: null,
    },
  },
  {
    id: "gemini-cli",
    name: "Gemini CLI",
    senderName: "Gemini CLI",
    handle: "gemini",
    cord: CORD_COLORS.cobalt,
    tile: TILE_COLORS.cobalt,
    tileText: WHITE,
    homeSocket: 1,
    isShown: false,
    message: {
      at: "10:44",
      text: "Checked the new text in 14 locales. Two need a fix.",
      card: null,
    },
  },
  {
    id: "northwind",
    name: "Northwind",
    senderName: "Northwind agent",
    handle: "northwind",
    cord: CORD_COLORS.bone,
    tile: TILE_COLORS.bone,
    tileText: INK,
    homeSocket: 3,
    isShown: true,
    message: {
      at: "10:14",
      text: "5 is right. We changed it on Monday. The release note is attached.",
      card: {
        kind: "artefact",
        title: "webhook-retries.md",
        detail: "Artefact, version 1",
      },
    },
  },
];

export function isOutsideAgent({ id }: BoardAgent): boolean {
  return id === "northwind";
}

export interface BoardArea {
  readonly width: number;
  readonly height: number;
  readonly cordWidth: number;
}

export interface CordRoute {
  readonly start: Point;
  readonly end: Point;
  readonly cordWidth: number;
}

function columnOf({ id }: BoardAgent): number {
  return BOARD_AGENTS.findIndex((agent) => agent.id === id);
}

function columnCentre(column: number, { width }: BoardArea): number {
  return ((column + 0.5) / BOARD_AGENTS.length) * width;
}

export function socketPoint(socket: Socket, area: BoardArea): Point {
  return { x: columnCentre(socket, area), y: area.height };
}

export function socketInReach(
  free: readonly Socket[],
  plug: Point,
  reach: number,
  area: BoardArea,
): Socket | null {
  let nearest: Socket | null = null;
  let nearestDistance = reach;
  for (const socket of free) {
    const { x, y } = socketPoint(socket, area);
    const distance = Math.hypot(x - plug.x, y - plug.y);
    if (distance > nearestDistance) continue;
    nearest = socket;
    nearestDistance = distance;
  }
  return nearest;
}

export function cordRoute(
  agent: BoardAgent,
  place: CordPlace,
  area: BoardArea,
): CordRoute {
  const { cordWidth } = area;
  const start = { x: columnCentre(columnOf(agent), area), y: 0 };
  const end =
    place === "loose"
      ? { x: start.x + cordWidth * 1.6, y: cordWidth * 6 }
      : socketPoint(place, area);
  return { start, end, cordWidth };
}

export function cordLength(
  { start, cordWidth }: CordRoute,
  end: Point,
): number {
  const reach = Math.hypot(end.x - start.x, end.y - start.y);
  const paidOut = (reach / cordWidth - LOOSE_REACH) * SAG_FOR_REACH;
  const sag = Math.min(FULL_SAG, LOOSE_SAG + Math.max(0, paidOut));
  return reach + sag * cordWidth;
}

export function hangCord(route: CordRoute): Rope {
  return createRope(route.start, route.end, cordLength(route, route.end));
}
