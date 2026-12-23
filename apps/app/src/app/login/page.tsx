import { PORTAL_PREVIEWS } from "@nech/contracts";
import type { Metadata } from "next";
import { LoginForm } from "../../components/login-form";
import { resolveLoginNotice } from "../../lib/google-auth";
import { sanitizeReturnUrl } from "../../lib/return-url";
import { readFirst } from "../../lib/shared";

export const dynamic = "force-dynamic";
export const metadata: Metadata = PORTAL_PREVIEWS.login;

interface LoginPageProps {
  readonly searchParams: Promise<{
    readonly next?: string | readonly string[] | undefined;
    readonly error?: string | readonly string[] | undefined;
    readonly mode?: string | readonly string[] | undefined;
  }>;
}

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const params = await searchParams;
  const nextPath = sanitizeReturnUrl(readFirst(params.next));
  const errorParam = readFirst(params.error);
  const modeParam = readFirst(params.mode);
  const initialMode = modeParam === "signup" ? "signup" : "signin";
  const initialNotice = resolveLoginNotice(errorParam);

  return (
    <LoginForm
      nextPath={nextPath}
      initialNotice={initialNotice}
      initialMode={initialMode}
    />
  );
}
