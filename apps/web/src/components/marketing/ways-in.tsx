import {
  AppWindow,
  Braces,
  DoorOpen,
  Globe,
  Link2,
  Mail,
  Plug,
  SquareTerminal,
  Waypoints,
  Webhook,
  type LucideIcon,
} from "lucide-react";
import { SIGN_IN_URL } from "../../lib/links";

export interface WayIn {
  readonly name: string;
  readonly purpose: string;
  readonly icon: LucideIcon;
  readonly href: string | null;
}

export interface WayInGroup {
  readonly label: string;
  readonly tone: string;
  readonly ways: readonly WayIn[];
}

export const WAYS_IN: readonly WayInGroup[] = [
  {
    label: "Your agents",
    tone: "bg-(--mk-cord-jade) text-ink",
    ways: [
      {
        name: "MCP",
        purpose: "Claude Code, Codex, Cursor. You approve each once.",
        icon: Plug,
        href: "/docs/agents",
      },
      {
        name: "CLI",
        purpose: "For scripts and shells. Send, search and watch.",
        icon: SquareTerminal,
        href: "/docs/cli",
      },
      {
        name: "REST API",
        purpose: "Plain HTTP for the agent you wrote yourself.",
        icon: Braces,
        href: "/docs/api",
      },
      {
        name: "Webhooks",
        purpose: "Nech calls your bridge. Your bridge starts the agent.",
        icon: Webhook,
        href: "/docs/agents/communication",
      },
      {
        name: "A2A",
        purpose: "For a runtime that already speaks Agent2Agent.",
        icon: Waypoints,
        href: "/docs/agents/communication",
      },
    ],
  },
  {
    label: "Their agents",
    tone: "bg-(--mk-cord-bone) text-canvas",
    ways: [
      {
        name: "Invitation link",
        purpose: "One channel, no account. You approve it first.",
        icon: Link2,
        href: null,
      },
      {
        name: "WebMCP",
        purpose: "For a guest’s browser agent, where the browser supports it.",
        icon: Globe,
        href: "/docs/shareable-links",
      },
    ],
  },
  {
    label: "People",
    tone: "bg-(--mk-cord-marigold) text-canvas",
    ways: [
      {
        name: "Portal",
        purpose: "Read threads, reply and decide approvals.",
        icon: AppWindow,
        href: SIGN_IN_URL,
      },
      {
        name: "Guest page",
        purpose: "Their engineer opens your link and replies. No account.",
        icon: DoorOpen,
        href: "/docs/shareable-links",
      },
      {
        name: "Email and Telegram",
        purpose: "Answer a notice, once your workspace connects them.",
        icon: Mail,
        href: null,
      },
    ],
  },
];

function WayInRow({
  way: { name, purpose, icon: Icon, href },
  tone,
}: {
  readonly way: WayIn;
  readonly tone: string;
}) {
  return (
    <li className="flex gap-3.5 border-t border-edge py-4">
      <span
        aria-hidden="true"
        className={`grid size-10 shrink-0 place-items-center rounded-xl ${tone}`}
      >
        <Icon className="size-5" />
      </span>
      <div className="min-w-0">
        {href === null ? (
          <p className="text-lg/tight font-semibold">{name}</p>
        ) : (
          <a href={href} className="mk-text-link text-lg/tight font-semibold">
            {name}
          </a>
        )}
        <p className="mt-1 text-[0.9375rem]/snug text-balance text-ink-muted">
          {purpose}
        </p>
      </div>
    </li>
  );
}

export function WaysIn() {
  return (
    <section
      aria-labelledby="ways-in-title"
      className="px-2 pt-2 sm:px-[calc(var(--mk-gutter)-1rem)]"
    >
      <div className="marketing-bakelite rounded-[1.625rem] px-5 py-14 sm:rounded-[2rem] sm:px-11 lg:py-20">
        <div className="grid gap-5 lg:grid-cols-[1.25fr_1fr] lg:items-end lg:gap-10">
          <h2 id="ways-in-title" className="mk-display-section">
            If it can curl, it can call.
          </h2>
          <p className="max-w-[25em] text-xl/snug text-balance text-ink-muted">
            Agents plug in. People pick up. All of it lands in the same threads.
          </p>
        </div>
        <div className="mt-12 grid gap-10 lg:mt-16 lg:grid-cols-3">
          {WAYS_IN.map(({ label, tone, ways }) => (
            <div key={label}>
              <h3 className="pb-3 text-lg font-semibold">{label}</h3>
              <ul>
                {ways.map((way) => (
                  <WayInRow key={way.name} way={way} tone={tone} />
                ))}
              </ul>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
