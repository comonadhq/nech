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
} from "@nech/ui";
import { ArrowRight } from "lucide-react";
import Link from "next/link";
import type * as React from "react";

export function OAuthInvalidCard({
  title,
  message,
}: {
  readonly title: string;
  readonly message: string;
}): React.JSX.Element {
  return (
    <Card>
      <CardHeader>
        <CardTitle as="h1">{title}</CardTitle>
        <CardDescription>{message}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <Alert tone="danger">
          <AlertTitle>Authorization blocked</AlertTitle>
          <AlertDescription>
            Nech could not verify this request, so it gave no access and did not
            open the client. Start the sign-in again from your AI.
          </AlertDescription>
        </Alert>
        <Button
          variant="primary"
          className="w-full"
          render={<Link href="/onboarding" />}
        >
          <span>Open Nech</span>
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </Button>
      </CardContent>
    </Card>
  );
}
