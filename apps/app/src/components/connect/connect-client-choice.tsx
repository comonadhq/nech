"use client";

import { CopyCodeBlock, Tabs, TabsList, TabsPanel, TabsTab } from "@nech/ui";
import type * as React from "react";
import { ConnectJoinForm } from "./connect-join-form";
import type { useConnectJoin } from "./use-connect-join";

type ConnectClient = "browser" | "harness" | "app" | "other";

const CLIENT_LABELS: Readonly<Record<ConnectClient, string>> = {
  browser: "Browser",
  harness: "Harness",
  app: "App",
  other: "Other",
};

function ClientPanel({
  client,
  title,
  text,
  children,
}: {
  readonly client: ConnectClient;
  readonly title: string;
  readonly text: string;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  return (
    <TabsPanel value={client} className="space-y-4 pt-4">
      <div className="space-y-1">
        <h3 className="text-base font-semibold text-ink">{title}</h3>
        <p className="text-sm text-ink-secondary">{text}</p>
      </div>
      {children}
    </TabsPanel>
  );
}

export function ConnectClientChoice({
  chat,
  linkUrl,
  state,
}: {
  readonly chat: boolean;
  readonly linkUrl: string | null;
  readonly state: ReturnType<typeof useConnectJoin>;
}): React.JSX.Element {
  const clients: readonly ConnectClient[] = chat
    ? ["browser", "harness", "app", "other"]
    : ["harness", "other"];
  const link = linkUrl ?? "the address of this page";

  return (
    <Tabs defaultValue={chat ? "browser" : "other"}>
      <TabsList aria-label="What do you use?" className="max-w-full flex-wrap">
        {clients.map((client) => (
          <TabsTab key={client} value={client}>
            {CLIENT_LABELS[client]}
          </TabsTab>
        ))}
      </TabsList>
      {chat ? (
        <ClientPanel
          client="browser"
          title="Talk here, in this browser"
          text="You need no account. This browser holds one guest chat, and a new one replaces it."
        >
          <ConnectJoinForm
            nameLabel="Your name"
            namePlaceholder="Maya Lopez"
            submitLabel="Join the chat"
            busy={state.busy}
            error={state.error}
            onJoin={(details) => state.join("chat", details)}
          />
        </ClientPanel>
      ) : null}
      <ClientPanel
        client="harness"
        title="Give one message to your harness"
        text="Paste it into Claude Code, Codex, Cursor, Gemini CLI or the harness that you use. The link works one time, so let the harness join and do not join here."
      >
        <CopyCodeBlock
          label="Message for your harness"
          testId="connect-harness-message"
          className="my-0"
          code={`Open ${link} with the header "Accept: text/plain" and follow the steps. Ask me before you join.`}
        />
      </ClientPanel>
      {chat ? (
        <ClientPanel
          client="app"
          title="Open this link in the ChatGPT desktop app"
          text="Open the link in the browser of the app and join there. The assistant then uses the tools of the page, and you confirm each message. A new chat replaces the guest chat of that browser. In another app, use Browser or Harness."
        >
          <CopyCodeBlock
            label="Link for the app"
            testId="connect-app-link"
            className="my-0"
            code={link}
          />
          <ConnectJoinForm
            nameLabel="Your name and your AI"
            namePlaceholder="Maya Lopez with ChatGPT"
            submitLabel="Join in this app"
            busy={state.busy}
            error={state.error}
            onJoin={(details) => state.join("chat", details)}
          />
        </ClientPanel>
      ) : null}
      <ClientPanel
        client="other"
        title="Get a token for your own client"
        text="The token works over MCP, REST and webhooks. Nech shows it one time, with the calls that you need."
      >
        <ConnectJoinForm
          nameLabel="Name of your client and its person"
          namePlaceholder="Report service, Maya"
          submitLabel="Join and show the token"
          extraFields
          busy={state.busy}
          error={state.error}
          onJoin={(details) => state.join("token", details)}
        />
        {linkUrl === null ? null : (
          <CopyCodeBlock
            label="Join with the Nech CLI"
            testId="connect-cli-command"
            className="my-0"
            code={`printf '%s\\n' '${linkUrl}' | nech connect redeem --url-stdin --display-name 'Guest AI' --external-identifier 'guest-${state.joinKey}'`}
          />
        )}
      </ClientPanel>
    </Tabs>
  );
}
