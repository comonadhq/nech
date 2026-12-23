import { SHARE_IMAGE_IDS } from "@nech/contracts";
import { renderShareImage } from "../../../lib/share-image";

export const dynamic = "force-static";
export const dynamicParams = false;

export function generateStaticParams() {
  return SHARE_IMAGE_IDS.map((image) => ({ image }));
}

export async function GET(
  _request: Request,
  { params }: { readonly params: Promise<{ readonly image: string }> },
): Promise<Response> {
  const { image } = await params;
  const id = SHARE_IMAGE_IDS.find((known) => known === image);
  return id === undefined
    ? new Response(null, { status: 404 })
    : renderShareImage(id);
}
