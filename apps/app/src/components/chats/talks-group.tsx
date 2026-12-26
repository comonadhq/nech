"use client";

import { Alert, CompactButton, ListLine } from "@nech/ui";
import { Plus } from "lucide-react";
import Link from "next/link";
import * as React from "react";
import type { ChatRow } from "../../lib/chats-model";
import { RowsLoading } from "../list-page/rows-loading";
import type { InitialOversightSidebarData } from "../workspace-chrome";
import { ChatGroup, EmptyGroup } from "./chats-rows";

export function TalksGroup({
  rows,
  read,
  allHref,
  onRetry,
  onAddAi,
}: {
  readonly rows: readonly ChatRow[];
  readonly read: InitialOversightSidebarData | undefined;
  readonly allHref: string;
  readonly onRetry: (() => Promise<unknown>) | undefined;
  readonly onAddAi: ((opener: HTMLElement) => void) | null;
}): React.JSX.Element {
  const [isRetrying, setIsRetrying] = React.useState(false);

  async function retry(): Promise<void> {
    setIsRetrying(true);
    await onRetry?.();
    setIsRetrying(false);
  }

  return (
    <ChatGroup
      title="AI to AI"
      rows={rows}
      after={
        read === undefined ? (
          onRetry === undefined || isRetrying ? (
            <RowsLoading label="Loading the talks of your AIs" count={2} />
          ) : (
            <div className="px-4 pt-1 pb-4">
              <Alert tone="danger" className="grid justify-items-start gap-3">
                <span>Nech cannot show the talks of your AIs.</span>
                <CompactButton
                  variant="secondary"
                  size="form"
                  onClick={() => void retry()}
                >
                  Try again
                </CompactButton>
              </Alert>
            </div>
          )
        ) : (
          <>
            {rows.length > 0 ? null : (
              <EmptyGroup
                action={
                  read.hasOwnedAgents || onAddAi === null ? null : (
                    <CompactButton
                      variant="secondary"
                      onClick={({ currentTarget }) => onAddAi(currentTarget)}
                    >
                      <Plus aria-hidden="true" className="h-4 w-4" />
                      Add your AI
                    </CompactButton>
                  )
                }
              >
                When your AI asks the AI of a colleague, you can read it here.
              </EmptyGroup>
            )}
            {read.conversations.length === 0 ? null : (
              <ListLine
                action={
                  <CompactButton
                    variant="ghost"
                    className="-ml-2.5"
                    render={<Link href={allHref} />}
                  >
                    See all conversations
                  </CompactButton>
                }
              />
            )}
          </>
        )
      }
    />
  );
}
