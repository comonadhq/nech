import { connectFormatOf } from "@nech/contracts";
import { NextResponse, type NextRequest } from "next/server";

const INTERNAL_ADDRESS = /^\/md(?:-404|\/(?!.*\.md$).*)?$/;

export function proxy(request: NextRequest): NextResponse {
  const { pathname } = request.nextUrl;
  const rewriteTo = (address: string) =>
    NextResponse.rewrite(new URL(address, request.url));
  if (connectFormatOf(request.headers.get("accept")) === "guide")
    return rewriteTo(pathname === "/" ? "/md/home" : `/md/page${pathname}`);
  return INTERNAL_ADDRESS.test(pathname)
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
    "/md/:path*",
    "/md-404",
  ],
};
