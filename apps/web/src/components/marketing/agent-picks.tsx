"use client";

import type { AgentPresetSlug } from "@nech/contracts";
import { Button, cn } from "@nech/ui";
import { Plug } from "lucide-react";
import { createContext, use, useReducer, type ReactNode } from "react";
import {
  BOARD_AGENTS,
  isOutsideAgent,
  SOCKETS,
  type BoardAgent,
  type BoardAgentId,
  type CordPlace,
  type Socket,
} from "./agents";
import { AgentMark, type AgentMarkTone } from "./message-row";

export type AgentChoices = ReadonlyMap<BoardAgentId, CordPlace>;

export interface Board {
  readonly choices: AgentChoices;
  readonly pulls: ReadonlyMap<BoardAgentId, Socket | null>;
}

export type BoardAction =
  | { readonly kind: "press"; readonly agent: BoardAgent }
  | {
      readonly kind: "pull";
      readonly agent: BoardAgent;
      readonly aim: Socket | null;
    }
  | {
      readonly kind: "place";
      readonly agent: BoardAgent;
      readonly place: CordPlace;
    };

export const UNTOUCHED_BOARD: Board = { choices: new Map(), pulls: new Map() };

export function placeOf(choices: AgentChoices, agent: BoardAgent): CordPlace {
  return choices.get(agent.id) ?? (agent.isShown ? agent.homeSocket : "loose");
}

export function freeSocketsFor(
  choices: AgentChoices,
  agent: BoardAgent,
): readonly Socket[] {
  return SOCKETS.filter((socket) =>
    BOARD_AGENTS.every(
      (other) => other.id === agent.id || placeOf(choices, other) !== socket,
    ),
  );
}

function pressedPlace(choices: AgentChoices, agent: BoardAgent): CordPlace {
  if (placeOf(choices, agent) !== "loose") return "loose";
  const steps = (socket: Socket) => Math.abs(socket - agent.homeSocket);
  return freeSocketsFor(choices, agent).reduce<CordPlace>(
    (nearest, socket) =>
      nearest === "loose" || steps(socket) < steps(nearest) ? socket : nearest,
    "loose",
  );
}

function putPlug(
  { choices, pulls }: Board,
  agent: BoardAgent,
  place: CordPlace,
): Board {
  const isAccepted =
    place !== "loose" && freeSocketsFor(choices, agent).includes(place);
  return {
    choices: new Map(choices).set(agent.id, isAccepted ? place : "loose"),
    pulls: new Map([...pulls].filter(([id]) => id !== agent.id)),
  };
}

export function nextBoard(board: Board, action: BoardAction): Board {
  const { agent } = action;
  switch (action.kind) {
    case "press":
      return board.pulls.has(agent.id)
        ? board
        : putPlug(board, agent, pressedPlace(board.choices, agent));
    case "place":
      return putPlug(board, agent, action.place);
    case "pull":
      return {
        choices: board.choices,
        pulls: new Map(board.pulls).set(agent.id, action.aim),
      };
    default:
      return action satisfies never;
  }
}

export type LampLight = "on" | "near" | "off";

export function lampOf({ choices, pulls }: Board, socket: Socket): LampLight {
  if ([...pulls.values()].includes(socket)) return "near";
  const holder = BOARD_AGENTS.find(
    (agent) => placeOf(choices, agent) === socket,
  );
  return holder === undefined || pulls.has(holder.id) ? "off" : "on";
}

export function agentsOnTheLine(choices: AgentChoices): readonly BoardAgent[] {
  return BOARD_AGENTS.filter(
    (agent) => placeOf(choices, agent) !== "loose",
  ).sort((first, second) => first.message.at.localeCompare(second.message.at));
}

export interface AgentPick {
  readonly slug: AgentPresetSlug;
  readonly name: string;
}

export function pickedAgents(choices: AgentChoices): readonly AgentPick[] {
  return BOARD_AGENTS.flatMap(({ id, name }) =>
    id !== "northwind" && (choices.get(id) ?? "loose") !== "loose"
      ? [{ slug: id, name }]
      : [],
  );
}

interface AgentPicks extends Board {
  readonly act: (action: BoardAction) => void;
}

const AgentPicksContext = createContext<AgentPicks | null>(null);

export function AgentPicksProvider({
  children,
}: {
  readonly children?: ReactNode;
}) {
  const [board, act] = useReducer(nextBoard, UNTOUCHED_BOARD);
  return (
    <AgentPicksContext value={{ ...board, act }}>{children}</AgentPicksContext>
  );
}

export function useAgentPicks(): AgentPicks {
  const picks = use(AgentPicksContext);
  if (picks === null)
    throw new Error("useAgentPicks needs an AgentPicksProvider above it");
  return picks;
}

function cordStatus(agent: BoardAgent, isPlugged: boolean): string {
  if (isOutsideAgent(agent)) return isPlugged ? "Another company" : "Invite";
  return isPlugged ? "On the line" : "Plug in";
}

function markTone(agent: BoardAgent, isPlugged: boolean): AgentMarkTone {
  if (isOutsideAgent(agent)) return "ink";
  return isPlugged ? "cord" : "quiet";
}

export function AgentButton({ agent }: { readonly agent: BoardAgent }) {
  const { choices, act } = useAgentPicks();
  const isPlugged = placeOf(choices, agent) !== "loose";
  const isOutside = isOutsideAgent(agent);
  return (
    <Button
      variant="ghost"
      aria-pressed={isPlugged}
      onClick={() => act({ kind: "press", agent })}
      className={cn(
        "group h-auto w-full max-w-29 flex-col gap-0 self-end justify-self-center rounded-2xl px-0 pt-2.5 pb-(--tile-foot) text-ink hover:bg-transparent sm:rounded-[1.375rem] sm:pt-3",
        isOutside &&
          "marketing bg-surface-subtle hover:bg-surface-subtle focus-visible:-outline-offset-4",
      )}
    >
      <span className="w-min text-[0.6875rem]/tight sm:w-auto sm:text-sm">
        {agent.name}
        {isOutside ? <span className="sr-only">, another company</span> : null}
      </span>
      <span
        aria-hidden="true"
        className="hidden items-center gap-1 text-[0.8125rem]/normal font-normal text-ink-muted sm:flex lg:hidden xl:flex"
      >
        {isPlugged ? null : <Plug className="size-3" />}
        {cordStatus(agent, isPlugged)}
      </span>
      <AgentMark
        agent={agent}
        tone={markTone(agent, isPlugged)}
        className="mt-3 aspect-square w-[min(var(--tile),100%)] rounded-[0.9375rem] text-[1.625rem] transition-[background-color,translate] sm:rounded-[1.375rem] sm:text-[2.375rem] motion-safe:group-hover:-translate-y-1"
      />
    </Button>
  );
}

const LAMP_LIGHTS: Readonly<Record<LampLight, string>> = {
  on: "bg-(--mk-cord-marigold)",
  near: "scale-150 bg-(--mk-cord-marigold) outline-4 outline-(--mk-cord-marigold)/35",
  off: "bg-edge",
};

export function JackLamp({ socket }: { readonly socket: Socket }) {
  const light = lampOf(useAgentPicks(), socket);
  return (
    <span
      data-lamp={light}
      className={cn(
        "absolute bottom-full mb-2.5 size-2 rounded-full transition-colors sm:mb-3.5 motion-safe:transition-[background-color,scale]",
        LAMP_LIGHTS[light],
      )}
    />
  );
}
