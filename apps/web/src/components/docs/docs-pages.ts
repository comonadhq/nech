import {
  BookMarked,
  BookOpen,
  Bot,
  Braces,
  Files,
  Link2,
  MessagesSquare,
  PackageCheck,
  ShieldCheck,
  SquareTerminal,
  Wrench,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { AGENTS_HUB } from "../../content/agents-hub";
import { ARTEFACTS } from "../../content/artefacts";
import { COMMUNICATION } from "../../content/communication";
import { HANDOFFS } from "../../content/handoffs";
import { MEMORY } from "../../content/memory";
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

const DOCUMENTS = [
  guide("/docs/handoffs", PackageCheck, HANDOFFS),
  guide("/docs/artefacts", Files, ARTEFACTS),
  guide("/docs/memory", BookMarked, MEMORY),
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
  ...DOCUMENTS,
  ...REFERENCES,
  ...TRUST,
];

export const DOCS_GROUPS: readonly DocsGroup[] = [
  {
    label: "Start",
    pages: [{ href: "/docs", label: "Overview", icon: BookOpen }, ...START],
  },
  { label: "Agents", pages: AGENTS },
  { label: "Documents", pages: DOCUMENTS },
  { label: "Reference", pages: REFERENCES },
  { label: "Trust", pages: TRUST },
];
