import { NextResponse } from "next/server";
import type { ArtefactPicture } from "./api-client";

export type PictureSize = "chat" | "full";

const PICTURE_PATH =
  /^\/api\/(?:guest|workspaces\/[^/]+)\/artefacts\/[^/]+\/picture$/;

export function isPicturePath(pathname: string): boolean {
  return PICTURE_PATH.test(pathname);
}

const VERSION_PATTERN = /^[1-9]\d{0,9}$/;
const MAX_INT32 = 2_147_483_647;

export type PictureQuery =
  | {
      readonly ok: true;
      readonly versionNumber: number | undefined;
      readonly size: PictureSize;
    }
  | { readonly ok: false; readonly message: string };

export function parsePictureQuery(
  query: URLSearchParams,
  extraNames: readonly string[] = [],
): PictureQuery {
  const names = ["version", "size", ...extraNames];
  if ([...query.keys()].some((name) => !names.includes(name))) {
    return { ok: false, message: "unknown query parameter" };
  }
  const size = query.get("size") ?? "chat";
  if (size !== "chat" && size !== "full") {
    return { ok: false, message: "size must be chat or full" };
  }
  const version = query.get("version");
  if (version === null) return { ok: true, versionNumber: undefined, size };
  const versionNumber = VERSION_PATTERN.test(version) ? Number(version) : 0;
  return versionNumber < 1 || versionNumber > MAX_INT32
    ? { ok: false, message: "version must be a positive integer" }
    : { ok: true, versionNumber, size };
}

export function pictureResponse(picture: ArtefactPicture): NextResponse {
  const headers = new Headers({
    "Cache-Control": "private, no-cache",
    "Content-Disposition": "inline",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "Cross-Origin-Resource-Policy": "same-origin",
    "X-Content-Type-Options": "nosniff",
  });
  if (picture.etag !== null) headers.set("ETag", picture.etag);
  switch (picture.kind) {
    case "unchanged":
      return new NextResponse(null, { status: 304, headers });
    case "changed":
      headers.set("Content-Type", "image/webp");
      return new NextResponse(picture.body, { status: 200, headers });
    default: {
      const unhandled: never = picture;
      return unhandled;
    }
  }
}
