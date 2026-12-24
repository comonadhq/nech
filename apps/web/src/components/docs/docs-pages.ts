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
import { AGENTS_HUB } from "../../content/agents-hub";
import { COMMUNICATION } from "../../content/communication";
import type { PublicDocument } from "../../content/public-document";
import type { StaticPath } from "../../content/public-paths";
import { QUICKSTARTS } from "../../content/quickstarts";
import {
  API_REFERENCE,
  CLI_REFERENCE,
  MCP_REFERENCE,
} from "../../content/reference";
import { SECURITY } from "../../content/security";
import { SHAREABLE_LINKS } from "../../content/shareable-links";

export interface DocsPage {
  readonly href: StaticPath;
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

function guide(
  href: StaticPath,
  icon: LucideIcon,
  { label, title, summary, description }: PublicDocument,
): DocsGuide {
  return { href, icon, label, title, detail: summary ?? description };
}

const START = [guide("/docs/quickstarts", Zap, QUICKSTARTS)];

const AGENTS = [
  guide("/docs/agents", Bot, AGENTS_HUB),
  guide("/docs/agents/communication", MessagesSquare, COMMUNICATION),
  guide("/docs/shareable-links", Link2, SHAREABLE_LINKS),
];

const REFERENCES = [
  guide("/docs/mcp", Wrench, MCP_REFERENCE),
  guide("/docs/api", Braces, API_REFERENCE),
  guide("/docs/cli", SquareTerminal, CLI_REFERENCE),
];

const TRUST = [guide("/docs/security", ShieldCheck, SECURITY)];

export const DOCS_GUIDES: readonly DocsGuide[] = [
  ...START,
  ...AGENTS,
  ...REFERENCES,
  ...TRUST,
];

export const DOCS_GROUPS: readonly DocsGroup[] = [
  {
    label: "Start",
    pages: [{ href: "/docs", label: "Overview", icon: BookOpen }, ...START],
  },
  { label: "Agents", pages: AGENTS },
  { label: "Reference", pages: REFERENCES },
  { label: "Trust", pages: TRUST },
];
