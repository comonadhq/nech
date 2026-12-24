import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PublicPageView } from "../../../../components/public-page-view";
import { API_RESOURCES } from "../../../../content/api-resources";
import type { ApiResourcePath } from "../../../../content/public-paths";
import { pageMetadata, publicPage } from "../../../../lib/public-page/page";

interface GroupRoute {
  readonly params: Promise<{ readonly group: string }>;
}

export const dynamicParams = false;

export function generateStaticParams() {
  return API_RESOURCES.map((group) => ({ group }));
}

async function groupPath({
  params,
}: GroupRoute): Promise<ApiResourcePath | null> {
  const { group } = await params;
  return API_RESOURCES.includes(group) ? `/docs/api/${group}` : null;
}

export async function generateMetadata(route: GroupRoute): Promise<Metadata> {
  const path = await groupPath(route);
  return path === null ? { title: "API group not found" } : pageMetadata(path);
}

export default async function ApiGroupPage(route: GroupRoute) {
  const path = await groupPath(route);
  if (path === null) notFound();
  return <PublicPageView {...publicPage(path)} />;
}
