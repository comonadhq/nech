"use client";

import type { AgentPresetSlug } from "@nech/contracts";
import { Button, cn } from "@nech/ui";
import { Plug } from "lucide-react";
import { createContext, use, useReducer, type ReactNode } from "react";
import {
  BOARD_AGENTS,
  isOutsideAgent,
  type BoardAgent,
  type BoardAgentId,
} from "./agents";
import { AgentMark, type AgentMarkTone } from "./message-row";

export type AgentChoices = ReadonlyMap<BoardAgentId, boolean>;

export const UNTOUCHED_BOARD: AgentChoices = new Map();

export function isPluggedIn(choices: AgentChoices, agent: BoardAgent): boolean {
  return choices.get(agent.id) ?? agent.isShown;
}

export function pressAgent(
  choices: AgentChoices,
  agent: BoardAgent,
): AgentChoices {
  return new Map(choices).set(agent.id, !isPluggedIn(choices, agent));
}

export function agentsOnTheLine(choices: AgentChoices): readonly BoardAgent[] {
  return BOARD_AGENTS.filter((agent) => isPluggedIn(choices, agent)).sort(
    (first, second) => first.message.at.localeCompare(second.message.at),
  );
}

export interface AgentPick {
  readonly slug: AgentPresetSlug;
  readonly name: string;
}

export function pickedAgents(choices: AgentChoices): readonly AgentPick[] {
  return BOARD_AGENTS.flatMap(({ id, name }) =>
    id !== "northwind" && choices.get(id) === true ? [{ slug: id, name }] : [],
  );
}

interface AgentPicks {
  readonly choices: AgentChoices;
  readonly press: (agent: BoardAgent) => void;
}

const AgentPicksContext = createContext<AgentPicks | null>(null);

export function AgentPicksProvider({
  children,
}: {
  readonly children?: ReactNode;
}) {
  const [choices, press] = useReducer(pressAgent, UNTOUCHED_BOARD);
  return (
    <AgentPicksContext value={{ choices, press }}>{children}</AgentPicksContext>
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
  const { choices, press } = useAgentPicks();
  const isPlugged = isPluggedIn(choices, agent);
  const isOutside = isOutsideAgent(agent);
  return (
    <Button
      variant="ghost"
      aria-pressed={isPlugged}
      onClick={() => press(agent)}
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

export function JackLamp({ agent }: { readonly agent: BoardAgent }) {
  const { choices } = useAgentPicks();
  return (
    <span
      className={cn(
        "absolute bottom-full mb-2.5 size-2 rounded-full transition-colors sm:mb-3.5",
        isPluggedIn(choices, agent) ? "bg-(--mk-cord-marigold)" : "bg-edge",
      )}
    />
  );
}
