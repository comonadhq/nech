import { skillMarkdown, skillReferences } from "../../../lib/agent-skill";

export const dynamic = "force-static";
export const dynamicParams = false;

export function generateStaticParams() {
  return skillReferences.map((reference) => ({ reference }));
}

export async function GET(
  _request: Request,
  { params }: { readonly params: Promise<{ readonly reference: string }> },
): Promise<Response> {
  return skillMarkdown((await params).reference);
}
