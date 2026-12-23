import {
  AGENT_PRESET_SLUGS,
  shareOpenGraph,
  type AgentPresetSlug,
} from "@nech/contracts";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AgentGuideView } from "../../../../components/agent-guide-view";
import { resolveAgentGuide } from "../../../../lib/agent-guides";

export const dynamicParams = false;

export function generateStaticParams(): { slug: AgentPresetSlug }[] {
  return AGENT_PRESET_SLUGS.map((slug) => ({ slug }));
}

export async function generateMetadata({
  params,
}: {
  readonly params: Promise<{ readonly slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const guide = resolveAgentGuide(slug);
  if (guide === null) {
    return { title: "Agent guide not found" };
  }
  return {
    title: `${guide.displayName} agent setup`,
    description: guide.summary,
    alternates: { canonical: `/docs/agents/${guide.slug}` },
    openGraph: { ...shareOpenGraph(guide.slug), url: "./" },
  };
}

export default async function AgentGuidePage({
  params,
}: {
  readonly params: Promise<{ readonly slug: string }>;
}) {
  const { slug } = await params;
  const guide = resolveAgentGuide(slug);
  if (guide === null) {
    notFound();
  }
  return <AgentGuideView guide={guide} />;
}
