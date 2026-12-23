"use client";

import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@nech/ui";
import { RefreshCw } from "lucide-react";
import Link from "next/link";
import type * as React from "react";
import { BrandLockup } from "./brand-mark";

export function WorkspaceUnavailable({
  message,
}: {
  readonly message: string;
}): React.JSX.Element {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-6 bg-canvas px-4 py-12">
      <BrandLockup />
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>Workspace temporarily unavailable</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <Alert tone="danger">
            <AlertTitle>Service interruption</AlertTitle>
            <AlertDescription>{message}</AlertDescription>
          </Alert>
          <div className="flex items-center gap-3">
            <Button
              type="button"
              variant="primary"
              onClick={() => window.location.reload()}
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              <span>Retry</span>
            </Button>
            <Button variant="secondary" render={<Link href="/onboarding" />}>
              Back to workspaces
            </Button>
          </div>
        </CardContent>
      </Card>
    </main>
  );
}
