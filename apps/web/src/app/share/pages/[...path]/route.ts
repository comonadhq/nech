import { INNER_PAGES } from "../../../../lib/public-page/page-share";
import { renderPageShareImage } from "../../../../lib/share-image";

export const dynamic = "force-static";
export const dynamicParams = false;

export function generateStaticParams() {
  return [...INNER_PAGES.keys()].map((page) => ({
    path: page.slice(1).split("/"),
  }));
}

export async function GET(
  _request: Request,
  {
    params,
  }: { readonly params: Promise<{ readonly path: readonly string[] }> },
): Promise<Response> {
  const { path } = await params;
  const address = `/${path.join("/")}`;
  const page = [...INNER_PAGES].find(([known]) => known === address);
  return page === undefined
    ? new Response(null, { status: 404 })
    : renderPageShareImage(page[1]);
}
