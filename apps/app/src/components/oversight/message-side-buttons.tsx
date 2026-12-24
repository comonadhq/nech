"use client";

import {
  Alert,
  AlertDescription,
  Button,
  buttonVariants,
  Menu,
  MenuContent,
  MenuItem,
  MenuTrigger,
} from "@nech/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, MessageCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import type * as React from "react";
import {
  formatConversationSide,
  labelSidesToMessage,
  type ConversationSide,
} from "../../lib/oversight-model";
import { createDirectMessage } from "../knowledge/knowledge-api";

const MAX_BUTTONS = 2;

export function MessageSideButtons({
  workspaceSlug,
  workspaceScope,
  sides,
}: {
  readonly workspaceSlug: string;
  readonly workspaceScope: string;
  readonly sides: readonly ConversationSide[];
}): React.JSX.Element | null {
  const router = useRouter();
  const queryClient = useQueryClient();
  const open = useMutation({
    mutationFn: async (side: ConversationSide) => {
      const result = await createDirectMessage({
        workspaceSlug,
        participantId: side.participantId,
      });
      if (!result.ok) throw new Error(result.message);
      return result.data;
    },
    onSuccess: (conversationId) => {
      void queryClient.invalidateQueries({
        queryKey: ["workspace-shell", workspaceScope],
      });
      router.push(
        `/w/${encodeURIComponent(workspaceSlug)}/dm/${encodeURIComponent(conversationId)}`,
      );
    },
  });
  if (sides.length === 0) return null;
  return (
    <div className="flex max-w-full flex-col items-start gap-2">
      <div className="flex max-w-full flex-wrap gap-2">
        {sides.length <= MAX_BUTTONS ? (
          labelSidesToMessage(sides).map(({ side, label }) => (
            <Button
              key={side.participantId}
              type="button"
              variant={side.isYourAi ? "primary" : "secondary"}
              size="sm"
              title={formatConversationSide(side)}
              className="max-w-full"
              disabled={open.isPending}
              onClick={() => open.mutate(side)}
            >
              <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="truncate">Message {label}</span>
            </Button>
          ))
        ) : (
          <Menu>
            <MenuTrigger
              disabled={open.isPending}
              className={buttonVariants({ variant: "secondary", size: "sm" })}
            >
              <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Message one side</span>
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            </MenuTrigger>
            <MenuContent>
              {sides.map((side) => (
                <MenuItem
                  key={side.participantId}
                  onSelect={() => open.mutate(side)}
                >
                  {formatConversationSide(side)}
                </MenuItem>
              ))}
            </MenuContent>
          </Menu>
        )}
      </div>
      {open.isError ? (
        <Alert tone="danger">
          <AlertDescription>{open.error.message}</AlertDescription>
        </Alert>
      ) : null}
    </div>
  );
}
