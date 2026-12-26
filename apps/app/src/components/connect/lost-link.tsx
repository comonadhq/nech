import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@nech/ui";
import Link from "next/link";
import type * as React from "react";
import { nameGuestChat, type GuestChatHere } from "../../lib/guest-chat-here";
import { BrandLockup } from "../brand-mark";

export function LostLink({
  chatHere,
}: {
  readonly chatHere: GuestChatHere | null;
}): React.JSX.Element {
  return (
    <main
      className="flex min-h-screen flex-col items-center justify-center gap-6 bg-canvas px-4 py-12"
      data-testid="connect-lost-page"
    >
      <BrandLockup />
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle as="h1">
            {chatHere === null
              ? "This link does not open a chat"
              : "Your chat is in this browser"}
          </CardTitle>
          <CardDescription className="[overflow-wrap:anywhere]">
            {chatHere === null
              ? "The link can be cut short, used, ended or stopped."
              : `You joined ${nameGuestChat(chatHere)} here.`}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-sm text-ink">
          {chatHere === null ? null : (
            <Button
              size="lg"
              className="w-full"
              render={<Link href="/guest" prefetch={false} />}
            >
              Open the chat
            </Button>
          )}
          <p>
            {chatHere === null ? "Compare" : "For a different chat, compare"}{" "}
            the address with the message that you got. A part of it can be
            missing at the end.
          </p>
          <p>
            If the address is complete, ask the person who sent it for a new
            link.
          </p>
        </CardContent>
      </Card>
    </main>
  );
}
