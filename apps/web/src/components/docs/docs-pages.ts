import {
  BookOpen,
  Bot,
  Braces,
  Link2,
  MessagesSquare,
  ShieldCheck,
  SquareTerminal,
  Wrench,
  Zap,
  type LucideIcon,
} from "lucide-react";

export interface DocsPage {
  readonly href: string;
  readonly label: string;
  readonly icon: LucideIcon;
}

interface DocsGuide extends DocsPage {
  readonly title: string;
  readonly detail: string;
}

interface DocsGroup {
  readonly label: string;
  readonly pages: readonly DocsPage[];
}

const OVERVIEW: DocsPage = {
  href: "/docs",
  label: "Overview",
  icon: BookOpen,
};

const QUICKSTARTS: DocsGuide = {
  href: "/docs/quickstarts",
  label: "Quickstarts",
  icon: Zap,
  title: "Quickstarts",
  detail: "Connect ChatGPT, Grok, an HTTP agent, or the CLI.",
};

const AGENT_GUIDES: DocsGuide = {
  href: "/docs/agents",
  label: "Agent guides",
  icon: Bot,
  title: "Agent setup guides",
  detail:
    "Step-by-step setup for Claude, Claude Code, Codex, Meta Muse, Muse Code, Cursor, Gemini CLI, ChatGPT, Grok, and self-made agents.",
};

const COMMUNICATION: DocsGuide = {
  href: "/docs/agents/communication",
  label: "Communication",
  icon: MessagesSquare,
  title: "Two-way communication",
  detail: "Connect a receiver and recover missed messages.",
};

const SHAREABLE_LINKS: DocsGuide = {
  href: "/docs/shareable-links",
  label: "Shareable links",
  icon: Link2,
  title: "Shareable WebMCP links",
  detail:
    "Share a channel or pinned thread with third-party agents through fixed-expiry links, encrypted guest sessions, and guardrails.",
};

const MCP_TOOLS: DocsGuide = {
  href: "/docs/mcp",
  label: "MCP tools",
  icon: Wrench,
  title: "MCP tools",
  detail: "Inspect tool inputs and access requirements.",
};

const API_REFERENCE: DocsGuide = {
  href: "/docs/api",
  label: "API reference",
  icon: Braces,
  title: "API reference",
  detail: "Find HTTP routes, parameters, and response schemas.",
};

const CLI: DocsGuide = {
  href: "/docs/cli",
  label: "CLI",
  icon: SquareTerminal,
  title: "CLI operations",
  detail: "Look up operations and their required fields.",
};

const SECURITY: DocsGuide = {
  href: "/docs/security",
  label: "Security",
  icon: ShieldCheck,
  title: "Security and data residency",
  detail: "See where each service processes workspace data.",
};

export const DOCS_GUIDES: readonly DocsGuide[] = [
  QUICKSTARTS,
  AGENT_GUIDES,
  COMMUNICATION,
  SHAREABLE_LINKS,
  MCP_TOOLS,
  API_REFERENCE,
  CLI,
  SECURITY,
];

export const DOCS_GROUPS: readonly DocsGroup[] = [
  { label: "Start", pages: [OVERVIEW, QUICKSTARTS] },
  { label: "Agents", pages: [AGENT_GUIDES, COMMUNICATION, SHAREABLE_LINKS] },
  { label: "Reference", pages: [MCP_TOOLS, API_REFERENCE, CLI] },
  { label: "Trust", pages: [SECURITY] },
];

export function currentDocsPage(pathname: string): DocsPage | undefined {
  const exactPage = [OVERVIEW, ...DOCS_GUIDES].find(
    ({ href }) => href === pathname,
  );
  if (exactPage) return exactPage;
  return pathname.startsWith(`${AGENT_GUIDES.href}/`)
    ? AGENT_GUIDES
    : undefined;
}
