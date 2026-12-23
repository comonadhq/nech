import { mock } from "bun:test";
import type { Metadata } from "next";

export interface SharePreview {
  readonly title: string | undefined;
  readonly description: string | null;
  readonly siteName: string | undefined;
  readonly type: string | undefined;
  readonly url: string | null | undefined;
  readonly images: readonly object[];
  readonly card: string | undefined;
  readonly cardImages: readonly object[];
}

function previewImages(
  images: readonly (string | { readonly url: string })[] = [],
): readonly object[] {
  return images.map((image) =>
    typeof image === "string"
      ? { url: image }
      : { ...image, url: String(image.url) },
  );
}

export async function resolveSharePreview(
  segments: readonly Metadata[],
  pathname: string,
): Promise<SharePreview> {
  await mock.module("server-only", () => ({}));
  const { accumulateMetadata } =
    await import("next/dist/lib/metadata/resolve-metadata");
  const { openGraph, twitter } = await accumulateMetadata(
    pathname,
    segments.map((metadata) => [metadata, null]),
    Promise.resolve(pathname),
    { trailingSlash: false, isStaticMetadataRouteFile: false },
  );
  return {
    title: openGraph?.title.absolute,
    description: openGraph?.description ?? null,
    siteName: openGraph?.siteName,
    type: openGraph && "type" in openGraph ? openGraph.type : undefined,
    url: openGraph?.url?.toString(),
    images: previewImages(openGraph?.images),
    card: twitter && "card" in twitter ? twitter.card : undefined,
    cardImages: previewImages(twitter?.images),
  };
}
