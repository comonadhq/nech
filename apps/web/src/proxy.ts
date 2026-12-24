import { connectFormatOf } from "@nech/contracts";
import { NextResponse, type NextRequest } from "next/server";

const INTERNAL_ADDRESS = /^\/md(?:-404|\/(?!.*\.md$).*)?$/i;
const PAGE_ADDRESS = /^[\w/-]*$/;

function withoutEscapes(pathname: string): string {
  try {
    return decodeURI(pathname);
  } catch {
    return pathname;
  }
}

function copyOf(address: string): string {
  if (!PAGE_ADDRESS.test(address)) return "/md-404";
  return address === "/" ? "/md/home" : `/md/page${address}`;
}

export function proxy(request: NextRequest): NextResponse {
  const address = withoutEscapes(request.nextUrl.pathname);
  const rewriteTo = (target: string) =>
    NextResponse.rewrite(new URL(target, request.url));
  if (connectFormatOf(request.headers.get("accept")) === "guide")
    return rewriteTo(copyOf(address));
  return INTERNAL_ADDRESS.test(address)
    ? rewriteTo("/_not-found")
    : NextResponse.next();
}

export const config = {
  matcher: [
    {
      source: "/((?!_next/|api/|share/|waitlist/|start$|apple-icon$|.*\\.).*)",
      has: [
        {
          type: "header",
          key: "accept",
          value:
            ".*[Tt][Ee][Xx][Tt]/(?:[Mm][Aa][Rr][Kk][Dd][Oo][Ww][Nn]|[Pp][Ll][Aa][Ii][Nn]).*",
        },
      ],
    },
    "/:internal((?:[mM]|%[46][dD])(?:[dD]|%[46]4))/:path*",
    "/md-404",
  ],
};
