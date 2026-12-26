import { Alert, AlertDescription, AlertTitle, Button } from "@nech/ui";
import Link from "next/link";
import type * as React from "react";
import { nameGuestChat, type GuestChatHere } from "../../lib/guest-chat-here";

export function ChatHereNotice({
  chat,
}: {
  readonly chat: GuestChatHere;
}): React.JSX.Element {
  return (
    <Alert tone="warning" data-testid="guest-chat-here">
      <AlertTitle>This browser has a guest chat already</AlertTitle>
      <AlertDescription className="grid justify-items-start gap-3 [overflow-wrap:anywhere]">
        <span>
          It is {nameGuestChat(chat)}. When you join here, that chat closes in
          this browser, and you need a new link to open it again.
        </span>
        <Button
          variant="secondary"
          render={<Link href="/guest" prefetch={false} />}
        >
          Open that chat
        </Button>
      </AlertDescription>
    </Alert>
  );
}
