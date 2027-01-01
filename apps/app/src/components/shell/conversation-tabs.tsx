"use client";

import { TabsList, TabsTab } from "@nech/ui";
import * as React from "react";
import { conversationViews } from "../../lib/return-url";

export const conversationTabs = conversationViews.filter(
  (view) => view !== "tasks",
);

export type ConversationTab = (typeof conversationTabs)[number];

const TAB_NAMES: Readonly<Record<ConversationTab, string>> = {
  threads: "Threads",
  knowledge: "Knowledge",
  memory: "Memory",
  members: "Members",
  instructions: "Instructions",
  audit: "Channel Audit",
};

export function ConversationTabs({
  shown,
  active,
}: {
  readonly shown: readonly ConversationTab[];
  readonly active: ConversationTab;
}): React.JSX.Element {
  const activeRef = React.useRef<HTMLButtonElement>(null);
  React.useEffect(() => {
    activeRef.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active]);
  return (
    <TabsList look="line" aria-label="Conversation views">
      {shown.map((tab) => (
        <TabsTab
          key={tab}
          look="line"
          value={tab}
          {...(tab === active ? { ref: activeRef } : {})}
        >
          {TAB_NAMES[tab]}
        </TabsTab>
      ))}
    </TabsList>
  );
}
