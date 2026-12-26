import { markdownFiles } from "../../../lib/public-page/site-files";

const FILES = markdownFiles();

export const dynamic = "force-static";
export const dynamicParams = false;

export function generateStaticParams() {
  return [...FILES.keys()].map((name) => ({ file: name.split("/") }));
}

export async function GET(
  _request: Request,
  { params }: { readonly params: Promise<{ readonly file: string[] }> },
): Promise<Response> {
  const copy = FILES.get((await params).file.join("/"));
  if (copy === undefined) return new Response(null, { status: 404 });
  return new Response(copy.body, {
    headers: {
      "content-type": "text/markdown; charset=utf-8",
      link: `<${copy.canonical}>; rel="canonical"`,
      vary: "Accept",
      "x-robots-tag": "noindex",
    },
  });
}
