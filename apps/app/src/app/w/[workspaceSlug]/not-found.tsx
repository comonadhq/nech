"use client";

import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@nech/ui";
import Link from "next/link";
import * as React from "react";
import { useChatMemory } from "../../../components/chat-memory-provider";
import { usePageRefresh } from "../../../components/chrome/page-refresh";
import { useOptionalWorkspaceId } from "../../../components/providers";
import { BrandLockup } from "../../../components/brand-mark";

export default function WorkspaceNotFound() {
  const workspaceId = useOptionalWorkspaceId();
  const memory = useChatMemory();
  const refresh = usePageRefresh();
  React.useEffect(() => {
    if (workspaceId === undefined) return;
    const hasUnsent = memory
      .listTexts()
      .some(
        ({ sentFrom, draft }) =>
          sentFrom?.workspaceId === workspaceId && !draft.mayHaveArrived,
      );
    if (hasUnsent) void refresh();
  }, [memory, workspaceId, refresh]);

  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-6 bg-canvas px-4 py-12">
      <BrandLockup />
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle as="h1">Not found</CardTitle>
          <CardDescription>
            This workspace or conversation does not exist or your account does
            not have access to it.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button variant="primary" render={<Link href="/" />}>
            Return to your workspaces
          </Button>
        </CardContent>
      </Card>
    </main>
  );
}
