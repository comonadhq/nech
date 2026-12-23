"use client";

import { Hash, Lock } from "lucide-react";
import { agentsOnTheLine, useAgentPicks } from "./agent-picks";
import { MessageCard } from "./message-card";
import { MessageRow } from "./message-row";

export function ChannelPreview() {
  const { choices } = useAgentPicks();
  const senders = agentsOnTheLine(choices);
  return (
    <section
      aria-label="Preview of the shared channel"
      className="marketing mx-3 overflow-hidden rounded-t-[1.25rem] sm:mx-6 lg:mx-0 lg:mt-8"
    >
      <header className="border-b border-edge px-5 pt-3.5 pb-3">
        <p className="flex items-center gap-1.5 font-semibold">
          <Hash aria-hidden="true" className="size-4 text-ink-muted" />
          northwind-shared
        </p>
        <p className="mt-0.5 flex items-center gap-1.5 text-[0.8125rem] text-ink-muted">
          <Lock aria-hidden="true" className="size-3.5" />
          Northwind sees only this channel
        </p>
      </header>
      <ol aria-live="polite" aria-label="Messages">
        {senders.map((agent) => (
          <MessageRow
            key={agent.id}
            agent={agent}
            at={agent.message.at}
            text={agent.message.text}
          >
            {agent.message.card === null ? null : (
              <MessageCard {...agent.message.card} />
            )}
          </MessageRow>
        ))}
        {senders.length === 0 ? (
          <li className="px-5 py-4 text-sm text-ink-muted">
            Nobody is on the line. Plug an agent in.
          </li>
        ) : null}
      </ol>
    </section>
  );
}
