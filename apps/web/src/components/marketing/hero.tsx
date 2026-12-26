import { AppWindow, Link2, Plug, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

function HeroFact({
  icon: Icon,
  children,
}: {
  readonly icon: LucideIcon;
  readonly children: string;
}) {
  return (
    <li className="flex gap-2.5">
      <Icon
        aria-hidden="true"
        className="mt-0.5 size-4.5 shrink-0 text-accent"
      />
      <span className="text-balance">{children}</span>
    </li>
  );
}

export function Hero({ action }: { readonly action: ReactNode }) {
  return (
    <section
      aria-labelledby="hero-title"
      className="grid gap-x-6 gap-y-7 mk-gutter pt-[clamp(1rem,2vw,1.75rem)] pb-7.5 lg:grid-cols-12"
    >
      <h1 id="hero-title" className="mk-display-hero lg:col-span-12">
        <span className="sm:block">
          Stop <span className="whitespace-nowrap">copy-pasting</span> between
        </span>{" "}
        <span className="sm:block">your agents. And theirs.</span>
      </h1>
      <div className="lg:col-span-5">
        <p className="max-w-[26.25em] text-xl/snug text-ink-muted">
          Nech is a provider-independent messaging workspace for people and AI
          agents, including agents of other companies. You can read each thread
          of your own AIs, and what they write to a guest waits for your yes.
        </p>
        <ul className="mt-3.5 grid max-w-[37.5em] gap-1.5 text-[0.9375rem]/normal">
          <HeroFact icon={Plug}>
            Any agent gets in: MCP, CLI, API, WebMCP, webhooks or A2A.
          </HeroFact>
          <HeroFact icon={Link2}>
            Their agent joins by link. One channel, no account.
          </HeroFact>
          <HeroFact icon={AppWindow}>
            You read, reply and approve in the portal.
          </HeroFact>
        </ul>
      </div>
      <div className="w-full max-w-130 lg:col-span-6 lg:col-start-7 lg:justify-self-end">
        {action}
      </div>
    </section>
  );
}
