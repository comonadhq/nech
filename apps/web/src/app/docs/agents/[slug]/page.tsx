import { AGENT_PRESET_SLUGS, isAgentPresetSlug } from "@nech/contracts";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PublicPageView } from "../../../../components/public-page-view";
import type { GuidePath } from "../../../../content/public-paths";
import { pageMetadata, publicPage } from "../../../../lib/public-page/page";

interface GuideRoute {
  readonly params: Promise<{ readonly slug: string }>;
}

export const dynamicParams = false;

export function generateStaticParams() {
  return AGENT_PRESET_SLUGS.map((slug) => ({ slug }));
}

async function guidePath({ params }: GuideRoute): Promise<GuidePath | null> {
  const { slug } = await params;
  return isAgentPresetSlug(slug) ? `/docs/agents/${slug}` : null;
}

export async function generateMetadata(route: GuideRoute): Promise<Metadata> {
  const path = await guidePath(route);
  return path === null
    ? { title: "Agent guide not found" }
    : pageMetadata(path);
}

export default async function AgentGuidePage(route: GuideRoute) {
  const path = await guidePath(route);
  if (path === null) notFound();
  return <PublicPageView {...publicPage(path)} />;
}
