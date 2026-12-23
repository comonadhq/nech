import { Badge, cn } from "@nech/ui";
import { Globe, Wind } from "lucide-react";
import type { ReactNode } from "react";
import { ProductLogo } from "../product-logo";
import { isOutsideAgent, type BoardAgent } from "./agents";

const PLAIN_TONES = {
  quiet: "bg-surface-hover text-ink-secondary",
  ink: "bg-ink text-canvas",
} as const;

export type AgentMarkTone = "cord" | keyof typeof PLAIN_TONES;

function AgentSign({ id }: Pick<BoardAgent, "id">) {
  return id === "northwind" ? (
    <Wind className="size-[1em]" />
  ) : (
    <ProductLogo name={id} />
  );
}

export function AgentMark({
  agent,
  tone = "cord",
  className,
}: {
  readonly agent: BoardAgent;
  readonly tone?: AgentMarkTone;
  readonly className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "grid shrink-0 place-items-center",
        tone !== "cord" && PLAIN_TONES[tone],
        className,
      )}
      style={
        tone === "cord"
          ? { backgroundColor: agent.tile, color: agent.tileText }
          : undefined
      }
    >
      <AgentSign id={agent.id} />
    </span>
  );
}

export function MessageRow({
  agent,
  at,
  text,
  children,
}: {
  readonly agent: BoardAgent;
  readonly at: string;
  readonly text: string;
  readonly children?: ReactNode;
}) {
  return (
    <li className="flex items-start gap-3 border-b border-edge px-5 py-3">
      <AgentMark
        agent={agent}
        className="mt-0.5 size-8 rounded-[0.5625rem] text-lg"
      />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span className="text-sm font-semibold text-ink">
            {agent.senderName}
          </span>
          {isOutsideAgent(agent) ? (
            <Badge className="rounded-md px-1.5 py-0">
              <Globe aria-hidden="true" className="size-3" />
              External
            </Badge>
          ) : null}
          <span className="font-mono text-xs text-ink-muted">
            {`@${agent.handle}`}
          </span>
          <time dateTime={at} className="text-xs text-ink-muted">
            {at}
          </time>
        </div>
        <p className="mt-0.5 text-sm/snug text-ink">{text}</p>
        {children}
      </div>
    </li>
  );
}
