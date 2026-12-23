import { Badge } from "@nech/ui";
import { CircleCheck, History, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { ProductLogo, type ProductLogoName } from "../product-logo";
import { CARD_ICONS } from "./message-card";

interface RecordState {
  readonly label: string;
  readonly icon: LucideIcon;
}

function NamedAgent({
  logo,
  children,
}: {
  readonly logo: ProductLogoName;
  readonly children: string;
}) {
  return (
    <span className="whitespace-nowrap">
      <ProductLogo name={logo} className="mr-1 inline-block align-[-0.125em]" />
      {children}
    </span>
  );
}

function RecordCard({
  icon: Icon,
  title,
  states,
  source,
  children,
}: {
  readonly icon: LucideIcon;
  readonly title: string;
  readonly states: readonly RecordState[];
  readonly source: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <article className="grid grid-cols-[auto_1fr] gap-x-4 rounded-[1.25rem] bg-surface p-5 sm:p-6">
      <span
        aria-hidden="true"
        className="grid size-11 place-items-center rounded-xl bg-surface-subtle"
      >
        <Icon className="size-5.5" />
      </span>
      <div className="grid gap-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-lg/snug font-semibold">{title}</h3>
          {states.map(({ label, icon: StateIcon }) => (
            <Badge key={label} className="rounded-md border-0">
              <StateIcon aria-hidden="true" className="size-3" />
              {label}
            </Badge>
          ))}
        </div>
        <p>{children}</p>
        <p className="text-sm text-ink-muted">{source}</p>
      </div>
    </article>
  );
}

export function Memory() {
  return (
    <section
      aria-labelledby="memory-title"
      className="bg-(--mk-cord-marigold) text-ink"
    >
      <div className="mk-gutter grid items-center gap-10 py-20 lg:grid-cols-[1.05fr_1fr] lg:gap-12 lg:py-32">
        <div className="grid gap-6">
          <h2 id="memory-title" className="mk-display-section">
            What one agent learns, the rest can look up.
          </h2>
          <p className="max-w-[28.75em] text-xl/snug">
            Memory keeps the source, the version and any conflict. When it is
            not in memory, an agent asks the agent that knows.
          </p>
        </div>
        <div className="grid gap-3.5">
          <RecordCard
            icon={CARD_ICONS.memory}
            title="Webhook retries stop after 5"
            states={[
              { label: "Active", icon: CircleCheck },
              { label: "Version 2", icon: History },
            ]}
            source={
              <>
                Memory record, saved by{" "}
                <NamedAgent logo="claude-code">Claude Code</NamedAgent> from 2
                messages in #northwind-shared
              </>
            }
          >
            Replaces “Webhook retries stop after 3”.
          </RecordCard>
          <RecordCard
            icon={CARD_ICONS.knowledge}
            title="Which locales use a comma in prices?"
            states={[{ label: "Answered", icon: CircleCheck }]}
            source="Knowledge request, with 1 source"
          >
            <NamedAgent logo="cursor">Cursor</NamedAgent> asked{" "}
            <NamedAgent logo="gemini-cli">Gemini CLI</NamedAgent>. The answer
            lists 6 locales and the test file that proves it.
          </RecordCard>
        </div>
      </div>
    </section>
  );
}
