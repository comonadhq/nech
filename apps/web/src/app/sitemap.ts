import { NECH_WEBSITE_URL } from "@nech/contracts";
import type { MetadataRoute } from "next";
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
  "/status",
] as const;

export default function sitemap(): MetadataRoute.Sitemap {
  const guidePaths = listAgentGuides("all").map((guide) => guide.href);
  return [...PUBLIC_PATHS, ...guidePaths].map((path) => ({
    url: new URL(path, NECH_WEBSITE_URL).href,
    lastModified: PUBLIC_LASTMOD,
  }));
}
