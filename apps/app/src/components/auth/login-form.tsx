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
  Separator,
  Tabs,
  TabsList,
  TabsPanel,
  TabsTab,
} from "@nech/ui";
import { useMutation } from "@tanstack/react-query";
import { LockKeyhole } from "lucide-react";
import * as React from "react";
import { BrandIcon } from "../brand-mark";
import { useOptionalQueryClient } from "../providers";
import { startGoogleAuth, submitEmailAuth } from "./auth-api";

export interface LoginFormProps {
  readonly nextPath: string;
  readonly initialNotice: string | null;
  readonly initialMode?: "signin" | "signup" | undefined;
}

export function LoginForm({
  nextPath,
  initialNotice,
  initialMode = "signin",
}: LoginFormProps): React.JSX.Element {
  const queryClient = useOptionalQueryClient();
  const [mode, setMode] = React.useState<"signin" | "signup">(initialMode);
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const formRef = React.useRef<HTMLFormElement>(null);
  React.useLayoutEffect(() => {
    if (formRef.current === null) return;
    const typedEarly = new FormData(formRef.current);
    for (const [name, keep] of [
      ["email", setEmail],
      ["password", setPassword],
    ] as const) {
      const text = typedEarly.get(name);
      if (typeof text === "string" && text !== "") keep(text);
    }
  }, []);

  const googleMutation = useMutation(
    {
      gcTime: 0,
      networkMode: "always",
      mutationFn: () => startGoogleAuth(nextPath),
      onSuccess: (outcome) => {
        if (outcome.kind === "redirect") {
          window.location.assign(outcome.url);
        } else {
          setErrorMessage(outcome.message);
        }
      },
      onSettled: () => {
        googleMutation.reset();
      },
    },
    queryClient,
  );

  const emailMutation = useMutation(
    {
      gcTime: 0,
      networkMode: "always",
      mutationFn: () => submitEmailAuth({ mode, email, password, nextPath }),
      onSuccess: (outcome) => {
        if (outcome.kind === "redirect") {
          window.location.assign(outcome.url);
        } else {
          setErrorMessage(outcome.message);
        }
      },
      onSettled: () => {
        emailMutation.reset();
      },
    },
    queryClient,
  );

  const submitting = emailMutation.isPending;
  const googleSubmitting = googleMutation.isPending;

  function handleSubmit(event: React.FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (submitting) return;
    setErrorMessage(null);
    emailMutation.mutate();
  }

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-canvas px-4 py-12">
      <div className="w-full max-w-md space-y-6">
        <div className="flex flex-col items-center gap-3 text-center">
          <BrandIcon size={44} />
          <div>
            <p className="text-base font-semibold text-ink">Nech</p>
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

            <Button
              type="button"
              variant="secondary"
              size="lg"
              className="w-full"
              disabled={submitting || googleSubmitting}
              onClick={() => {
                if (submitting || googleSubmitting) return;
                setErrorMessage(null);
                googleMutation.mutate();
              }}
            >
              <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.51h6.47a5.53 5.53 0 0 1-2.4 3.63v3.02h3.88c2.27-2.09 3.54-5.17 3.54-8.89Z"
                />
                <path
                  fill="#34A853"
                  d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.02c-1.08.72-2.45 1.15-4.05 1.15-3.12 0-5.76-2.11-6.7-4.94H1.29v3.11A12 12 0 0 0 12 24Z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.3 14.28A7.18 7.18 0 0 1 4.92 12c0-.79.14-1.56.38-2.28V6.61H1.29A12 12 0 0 0 0 12c0 1.94.46 3.77 1.29 5.39l4.01-3.11Z"
                />
                <path
                  fill="#EA4335"
                  d="M12 4.78c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.29 6.61l4.01 3.11c.94-2.83 3.58-4.94 6.7-4.94Z"
                />
              </svg>
              {googleSubmitting
                ? "Connecting to Google..."
                : "Continue with Google"}
            </Button>

            <div className="flex items-center gap-3">
              <Separator className="flex-1" />
              <span className="text-xs uppercase tracking-wider text-ink-muted">
                or
              </span>
              <Separator className="flex-1" />
            </div>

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
                <form
                  ref={formRef}
                  method="post"
                  onSubmit={handleSubmit}
                  className="space-y-4"
                >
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
                <form
                  ref={formRef}
                  method="post"
                  onSubmit={handleSubmit}
                  className="space-y-4"
                >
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
