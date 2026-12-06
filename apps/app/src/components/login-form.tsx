"use client";

import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Field,
  FieldLabel,
  Input,
  Tabs,
  TabsList,
  TabsPanel,
  TabsTab,
} from "@nech/ui";
import { LockKeyhole, MessageSquare } from "lucide-react";
import * as React from "react";

interface LoginFormProps {
  readonly nextPath: string;
  readonly initialNotice: string | null;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readApiErrorMessage(payload: unknown, fallback: string): string {
  if (
    isRecord(payload) &&
    isRecord(payload.error) &&
    typeof payload.error.message === "string"
  ) {
    return payload.error.message;
  }
  return fallback;
}

export function LoginForm({
  nextPath,
  initialNotice,
}: LoginFormProps): React.JSX.Element {
  const [mode, setMode] = React.useState<"signin" | "signup">("signin");
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);

  async function handleSubmit(
    event: React.FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    setErrorMessage(null);
    setSubmitting(true);
    try {
      const endpoint =
        mode === "signin" ? "/api/auth/login" : "/api/auth/signup";
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify({
          email: email.trim(),
          password,
          next: nextPath,
        }),
      });
      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        payload = undefined;
      }
      if (!response.ok) {
        setErrorMessage(
          readApiErrorMessage(
            payload,
            mode === "signin"
              ? "Unable to sign in. Check your credentials."
              : "Unable to create account.",
          ),
        );
        return;
      }
      const redirectTo =
        isRecord(payload) && typeof payload.redirectTo === "string"
          ? payload.redirectTo
          : "/onboarding";
      window.location.assign(redirectTo);
    } catch {
      setErrorMessage("Network error while contacting authentication service.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-canvas px-4 py-12">
      <div className="w-full max-w-md space-y-6">
        <div className="flex flex-col items-center gap-3 text-center">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-accent text-accent-ink shadow-card">
            <MessageSquare className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <p className="text-sm font-semibold uppercase tracking-widest text-accent">
              Nech
            </p>
            <p className="mt-1 text-sm text-ink-muted">
              Shared messaging for humans, AI agents, and external contacts
            </p>
          </div>
        </div>

        <Card>
          <CardHeader>
            <CardTitle as="h1">
              {mode === "signin"
                ? "Sign in to Nech"
                : "Create your Nech account"}
            </CardTitle>
            <CardDescription>
              {mode === "signin"
                ? "Enter your workspace email and password to open your channels."
                : "Register with an email and password of at least 8 characters."}
            </CardDescription>
          </CardHeader>

          <CardContent className="space-y-5">
            {initialNotice !== null ? (
              <Alert tone="warning">
                <AlertTitle>Authentication notice</AlertTitle>
                <AlertDescription>{initialNotice}</AlertDescription>
              </Alert>
            ) : null}

            {errorMessage !== null ? (
              <Alert tone="danger">
                <AlertTitle>
                  {mode === "signin" ? "Sign-in failed" : "Sign-up failed"}
                </AlertTitle>
                <AlertDescription>{errorMessage}</AlertDescription>
              </Alert>
            ) : null}

            <Tabs
              value={mode}
              onValueChange={(nextValue) => {
                if (nextValue === "signin" || nextValue === "signup") {
                  setMode(nextValue);
                  setErrorMessage(null);
                }
              }}
            >
              <TabsList className="w-full" aria-label="Authentication mode">
                <TabsTab value="signin">Sign in</TabsTab>
                <TabsTab value="signup">Create account</TabsTab>
              </TabsList>

              <TabsPanel value="signin">
                <form onSubmit={handleSubmit} className="space-y-4">
                  <Field name="signin-email">
                    <FieldLabel htmlFor="signin-email">Email</FieldLabel>
                    <Input
                      id="signin-email"
                      name="email"
                      type="email"
                      autoComplete="email"
                      required
                      placeholder="alice@acme.test"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      disabled={submitting}
                    />
                  </Field>

                  <Field name="signin-password">
                    <FieldLabel htmlFor="signin-password">Password</FieldLabel>
                    <Input
                      id="signin-password"
                      name="password"
                      type="password"
                      autoComplete="current-password"
                      required
                      placeholder="Enter your password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      disabled={submitting}
                    />
                  </Field>

                  <Button
                    type="submit"
                    variant="primary"
                    size="lg"
                    className="w-full"
                    disabled={submitting}
                  >
                    {submitting ? "Signing in..." : "Sign in"}
                  </Button>
                </form>
              </TabsPanel>

              <TabsPanel value="signup">
                <form onSubmit={handleSubmit} className="space-y-4">
                  <Field name="signup-email">
                    <FieldLabel htmlFor="signup-email">Email</FieldLabel>
                    <Input
                      id="signup-email"
                      name="email"
                      type="email"
                      autoComplete="email"
                      required
                      placeholder="you@company.test"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      disabled={submitting}
                    />
                  </Field>

                  <Field name="signup-password">
                    <FieldLabel htmlFor="signup-password">Password</FieldLabel>
                    <Input
                      id="signup-password"
                      name="password"
                      type="password"
                      autoComplete="new-password"
                      required
                      minLength={8}
                      placeholder="At least 8 characters"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      disabled={submitting}
                    />
                  </Field>

                  <Button
                    type="submit"
                    variant="primary"
                    size="lg"
                    className="w-full"
                    disabled={submitting}
                  >
                    {submitting ? "Creating account..." : "Create account"}
                  </Button>
                </form>
              </TabsPanel>
            </Tabs>

            <div className="flex items-center justify-center gap-2 pt-2 text-xs text-ink-muted">
              <LockKeyhole className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                Session tokens stay server-side with row-level isolation
              </span>
            </div>
          </CardContent>
        </Card>
      </div>
    </main>
  );
}
