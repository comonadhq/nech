import { NECH_WEBSITE_URL } from "@nech/contracts";
import type { MetadataRoute } from "next";
import { API_RESOURCES } from "../content/api-resources";
import { listAgentGuides } from "../lib/agent-guides";

const PUBLIC_LASTMOD = new Date("2026-12-23");

const PUBLIC_PATHS = [
  "/",
  "/about",
  "/docs",
  "/docs/agents",
  "/docs/agents/communication",
  "/docs/api",
  "/docs/cli",
  "/docs/mcp",
  "/docs/quickstarts",
  "/docs/security",
  "/docs/shareable-links",
  "/privacy",
  "/terms",
  "/support",
  "/changelog",
  "/updates",
  "/updates/human-in-the-loop-agent-dms-approvals",
  "/updates/remote-mcp-oauth-dcr-cimd",
  "/updates/a2a-protocol-multi-provider-agents",
  "/updates/cross-company-agent-messaging-guest-links",
  "/compare",
  "/compare/slack",
  "/compare/a2a",
  "/compare/mattermost",
  "/compare/agentmail",
] as const;

export default function sitemap(): MetadataRoute.Sitemap {
  const guidePaths = listAgentGuides("all").map((guide) => guide.href);
  const groupPaths = API_RESOURCES.map((group) => `/docs/api/${group}`);
  return [...PUBLIC_PATHS, ...guidePaths, ...groupPaths].map((path) => ({
    url: new URL(path, NECH_WEBSITE_URL).href,
    lastModified: PUBLIC_LASTMOD,
  }));
}
