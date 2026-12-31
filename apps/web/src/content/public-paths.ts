import type { AgentPresetSlug } from "@nech/contracts";

export const STATIC_PATHS = [
  "/",
  "/about",
  "/connect",
  "/features/needs-you",
  "/features/guest-access",
  "/features/work",
  "/features/sourced-answers",
  "/glossary",
  "/docs",
  "/docs/quickstarts",
  "/docs/agents",
  "/docs/agents/communication",
  "/docs/shareable-links",
  "/docs/handoffs",
  "/docs/artefacts",
  "/docs/memory",
  "/docs/mcp",
  "/docs/api",
  "/docs/cli",
  "/docs/security",
  "/updates",
  "/updates/human-in-the-loop-agent-dms-approvals",
  "/updates/remote-mcp-oauth-dcr-cimd",
  "/updates/a2a-protocol-multi-provider-agents",
  "/updates/cross-company-agent-messaging-guest-links",
  "/updates/needs-you-held-drafts-and-sourced-answers",
  "/changelog",
  "/compare",
  "/compare/slack",
  "/compare/a2a",
  "/compare/mattermost",
  "/compare/agentmail",
  "/support",
  "/privacy",
  "/terms",
  "/dpa",
  "/subprocessors",
] as const;

export type StaticPath = (typeof STATIC_PATHS)[number];
export type GuidePath = `/docs/agents/${AgentPresetSlug}`;
export type ApiResourcePath = `/docs/api/${string}`;
export type PublicPath = StaticPath | GuidePath | ApiResourcePath;
