"use client";

import { Tabs, TabsList, TabsPanel, TabsTab } from "@nech/ui";
import { useEffect, useReducer, useSyncExternalStore } from "react";
import {
  recipeSamples,
  SELF_MADE_RECIPE_GROUPS,
  type SelfMadeRecipeGroup,
} from "../../lib/agent-guides";
import { recipeId } from "../../lib/public-page/ids";
import { CopyCode } from "./copy-code";
import { RecipeIntro } from "./recipe-intro";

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
      <RecipeIntro {...group} />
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
        {recipeSamples(group).map(({ tab, ...sample }) => (
          <TabsPanel key={tab} value={tab} keepMounted>
            <CopyCode
              {...sample}
              resetKey={tabChanges}
              testId={`recipe-code-${group.id}-${tab}`}
            />
          </TabsPanel>
        ))}
      </Tabs>
    </TabsPanel>
  );
}

const neverChanges = () => () => {};

function useRecipeInAddress(): string | undefined {
  const address = useSyncExternalStore(
    neverChanges,
    () => location.hash,
    () => "",
  );
  return SELF_MADE_RECIPE_GROUPS.find(
    ({ id }) => address === `#${recipeId(id)}`,
  )?.id;
}

export function RecipeTabs() {
  const named = useRecipeInAddress();
  const [tabChanges, countTabChange] = useReducer(
    (count: number) => count + 1,
    0,
  );
  useEffect(() => {
    if (named !== undefined)
      document.getElementById(recipeId(named))?.scrollIntoView();
  }, [named]);
  return (
    <Tabs
      key={named}
      defaultValue={named ?? "rest"}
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
