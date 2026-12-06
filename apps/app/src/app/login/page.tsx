import { LoginForm } from "../../components/login-form";
import { sanitizeReturnUrl } from "../../lib/return-url";

export const dynamic = "force-dynamic";

interface LoginPageProps {
  readonly searchParams: Promise<{
    readonly next?: string | readonly string[] | undefined;
    readonly error?: string | readonly string[] | undefined;
  }>;
}

function readFirst(
  value: string | readonly string[] | undefined,
): string | undefined {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value[0];
  return undefined;
}

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const params = await searchParams;
  const nextPath = sanitizeReturnUrl(readFirst(params.next));
  const errorParam = readFirst(params.error);
  const initialNotice =
    errorParam === "auth_unavailable"
      ? "Authentication service is temporarily unavailable. Try again shortly."
      : null;

  return <LoginForm nextPath={nextPath} initialNotice={initialNotice} />;
}
