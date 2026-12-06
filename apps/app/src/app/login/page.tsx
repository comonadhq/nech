import { LoginForm } from "../../components/login-form";
import { sanitizeReturnUrl } from "../../lib/return-url";
import { readFirst } from "../../lib/shared";

export const dynamic = "force-dynamic";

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
  const initialNotice =
    errorParam === "auth_unavailable"
      ? "Authentication service is temporarily unavailable. Try again shortly."
      : null;

  return (
    <LoginForm
      nextPath={nextPath}
      initialNotice={initialNotice}
      initialMode={initialMode}
    />
  );
}
