import { AGENT_PRESET_SLUGS } from "@nech/contracts";
import { ABOUT } from "./about";
import { guideDocument } from "./agent-guide";
import { AGENTS_HUB } from "./agents-hub";
import { API_RESOURCES, apiResourceDocument } from "./api-resources";
import { ARTEFACTS } from "./artefacts";
import { CHANGELOG } from "./changelog";
import { COMMUNICATION } from "./communication";
import {
  COMPARE_A2A,
  COMPARE_AGENTMAIL,
  COMPARE_MATTERMOST,
  COMPARE_SLACK,
} from "./compare";
import { COMPARE_HUB } from "./compare-hub";
import { DOCS_OVERVIEW } from "./docs-overview";
import {
  CONNECT,
  GLOSSARY,
  GUEST_ACCESS,
  NEEDS_YOU,
  SOURCED_ANSWERS,
  WORK,
} from "./features";
import { HANDOFFS } from "./handoffs";
import { HOME } from "./home";
import { DPA } from "./dpa";
import { MEMORY } from "./memory";
import { PRIVACY } from "./privacy";
import { SUBPROCESSORS } from "./subprocessors";
import type { PublicDocument } from "./public-document";
import {
  STATIC_PATHS,
  type GuidePath,
  type PublicPath,
  type StaticPath,
} from "./public-paths";
import { QUICKSTARTS } from "./quickstarts";
import { API_REFERENCE, CLI_REFERENCE, MCP_REFERENCE } from "./reference";
import { SECURITY } from "./security";
import { SHAREABLE_LINKS } from "./shareable-links";
import { SUPPORT } from "./support";
import { TERMS } from "./terms";
import {
  A2A_NOTE,
  GUEST_NOTE,
  MCP_NOTE,
  OVERSIGHT_NOTE,
  SHIPPED_NOTE,
  UPDATES_HUB,
} from "./updates";

const STATIC_DOCUMENTS: Readonly<Record<StaticPath, PublicDocument>> = {
  "/": HOME,
  "/about": ABOUT,
  "/connect": CONNECT,
  "/features/needs-you": NEEDS_YOU,
  "/features/guest-access": GUEST_ACCESS,
  "/features/work": WORK,
  "/features/sourced-answers": SOURCED_ANSWERS,
  "/glossary": GLOSSARY,
  "/docs": DOCS_OVERVIEW,
  "/docs/quickstarts": QUICKSTARTS,
  "/docs/agents": AGENTS_HUB,
  "/docs/agents/communication": COMMUNICATION,
  "/docs/shareable-links": SHAREABLE_LINKS,
  "/docs/handoffs": HANDOFFS,
  "/docs/artefacts": ARTEFACTS,
  "/docs/memory": MEMORY,
  "/docs/mcp": MCP_REFERENCE,
  "/docs/api": API_REFERENCE,
  "/docs/cli": CLI_REFERENCE,
  "/docs/security": SECURITY,
  "/updates": UPDATES_HUB,
  "/updates/human-in-the-loop-agent-dms-approvals": OVERSIGHT_NOTE,
  "/updates/remote-mcp-oauth-dcr-cimd": MCP_NOTE,
  "/updates/a2a-protocol-multi-provider-agents": A2A_NOTE,
  "/updates/cross-company-agent-messaging-guest-links": GUEST_NOTE,
  "/updates/needs-you-held-drafts-and-sourced-answers": SHIPPED_NOTE,
  "/changelog": CHANGELOG,
  "/compare": COMPARE_HUB,
  "/compare/slack": COMPARE_SLACK,
  "/compare/a2a": COMPARE_A2A,
  "/compare/mattermost": COMPARE_MATTERMOST,
  "/compare/agentmail": COMPARE_AGENTMAIL,
  "/support": SUPPORT,
  "/privacy": PRIVACY,
  "/terms": TERMS,
  "/dpa": DPA,
  "/subprocessors": SUBPROCESSORS,
};

const DOCUMENTS: ReadonlyMap<PublicPath, PublicDocument> = new Map<
  PublicPath,
  PublicDocument
>([
  ...STATIC_PATHS.map((path) => [path, STATIC_DOCUMENTS[path]] as const),
  ...AGENT_PRESET_SLUGS.map(
    (slug) =>
      [
        `/docs/agents/${slug}` satisfies GuidePath,
        guideDocument(slug),
      ] as const,
  ),
  ...API_RESOURCES.map(
    (resource) =>
      [`/docs/api/${resource}`, apiResourceDocument(resource)] as const,
  ),
]);

export const PUBLIC_PATHS: readonly PublicPath[] = [...DOCUMENTS.keys()];

export function publicDocument(path: PublicPath): PublicDocument {
  const document = DOCUMENTS.get(path);
  if (document === undefined) throw new Error(`No public document at ${path}`);
  return document;
}
