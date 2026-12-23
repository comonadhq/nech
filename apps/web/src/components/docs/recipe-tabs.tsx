"use client";

import { Tabs, TabsList, TabsPanel, TabsTab } from "@nech/ui";
import { useReducer } from "react";
import {
  SELF_MADE_RECIPE_GROUPS,
  type SelfMadeRecipeGroup,
} from "../../lib/agent-guides";
import { CopyCode } from "./copy-code";
import { GuideText } from "./guide-text";

function RecipePanel({
  group,
  tabChanges,
  onTabChange,
}: {
  readonly group: SelfMadeRecipeGroup;
  readonly tabChanges: number;
  readonly onTabChange: () => void;
}) {
  return (
    <TabsPanel value={group.id} keepMounted className="mt-6">
      <h3>{group.title}</h3>
      <p className="mt-1">
        <GuideText text={group.summary} />
      </p>
      <ul className="docs-handle mb-3 space-y-1">
        {group.endpointSummary.split(" · ").map((endpoint) => (
          <li key={endpoint}>{endpoint}</li>
        ))}
      </ul>
      <p className="text-ink-muted">
        <GuideText text={group.authNote} />
      </p>
      <Tabs
        defaultValue="typescript"
        onValueChange={onTabChange}
        data-testid={`recipe-languages-${group.id}`}
      >
        <TabsList
          aria-label={`${group.title} code language`}
          className="flex flex-wrap overflow-x-visible"
        >
          {group.tabs.map((tab) => (
            <TabsTab
              key={tab.language}
              value={tab.language}
              data-testid={`recipe-lang-${group.id}-${tab.language}`}
            >
              {tab.label}
            </TabsTab>
          ))}
        </TabsList>
        {group.tabs.map((tab) => (
          <TabsPanel key={tab.language} value={tab.language} keepMounted>
            <CopyCode
              label={`${group.title} (${tab.label})`}
              language={tab.language}
              code={tab.code}
              resetKey={tabChanges}
              testId={`recipe-code-${group.id}-${tab.language}`}
            />
          </TabsPanel>
        ))}
      </Tabs>
    </TabsPanel>
  );
}

export function RecipeTabs() {
  const [tabChanges, countTabChange] = useReducer(
    (count: number) => count + 1,
    0,
  );
  return (
    <Tabs
      defaultValue="rest"
      onValueChange={countTabChange}
      data-testid="self-made-transport-tabs"
    >
      <TabsList
        aria-label="Self-made agent transports"
        className="flex w-full flex-wrap overflow-x-visible"
      >
        {SELF_MADE_RECIPE_GROUPS.map((group) => (
          <TabsTab
            key={group.id}
            value={group.id}
            data-testid={`recipe-transport-${group.id}`}
          >
            {group.title}
          </TabsTab>
        ))}
      </TabsList>
      {SELF_MADE_RECIPE_GROUPS.map((group) => (
        <RecipePanel
          key={group.id}
          group={group}
          tabChanges={tabChanges}
          onTabChange={countTabChange}
        />
      ))}
    </Tabs>
  );
}
