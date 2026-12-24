import type { NextRequest } from "next/server";
import { getCanonicalWebOrigin } from "./origin";

const FORM_BODY = /^application\/x-www-form-urlencoded\b/i;
const SIGN_IN_FIELDS = ["email", "password"];
const SIGN_IN_PARAMETERS = ["next", "error", "mode"];

export function findPageToReopen({
  method,
  headers,
  nextUrl: { pathname, search, searchParams },
}: NextRequest): URL | null {
  if (pathname.startsWith("/api/")) return null;
  const isBrowserForm =
    method === "POST" &&
    FORM_BODY.test(headers.get("content-type") ?? "") &&
    (headers.get("accept") ?? "").includes("text/html");
  const hasSignInFields =
    pathname === "/login" &&
    SIGN_IN_FIELDS.some((name) => searchParams.has(name));
  if (!isBrowserForm && !hasSignInFields) return null;

  const page = new URL(getCanonicalWebOrigin());
  page.pathname = pathname;
  if (!hasSignInFields) {
    page.search = search;
    return page;
  }
  for (const name of SIGN_IN_PARAMETERS) {
    const value = searchParams.get(name);
    if (value !== null) page.searchParams.set(name, value);
  }
  return page;
}
