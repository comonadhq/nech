import type { AgentPresetSlug } from "@nech/contracts";
import { AGENT_GUIDES_BY_SLUG, formatAuthKindLabel } from "../lib/agent-guides";
import type { PublicDocument } from "./public-document";

export function guideDocument(slug: AgentPresetSlug): PublicDocument {
  const guide = AGENT_GUIDES_BY_SLUG[slug];
  return {
    family: "guide",
    agent: slug,
    label: guide.displayName,
    title:
      slug === "custom"
        ? "Connect your own agent to Nech"
        : `Connect ${guide.displayName} to Nech`,
    metaTitle: `${guide.displayName} agent setup | Nech`,
    description: guide.summary,
    lead: guide.summary,
    facts: [
      guide.categoryLabel,
      `Default: ${guide.defaultTransport.toUpperCase()}`,
      formatAuthKindLabel(guide.defaultAuthKind),
      `Supported transports: ${guide.supportedTransports
        .map((transport) => transport.toUpperCase())
        .join(", ")}`,
    ],
    blocks: [],
  };
}
