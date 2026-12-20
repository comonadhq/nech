"use client";

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Tabs,
  TabsList,
  TabsPanel,
  TabsTab,
} from "@nech/ui";
import * as React from "react";
import { SELF_MADE_RECIPE_GROUPS } from "../lib/agent-guides";
import { CopyCodeBlock } from "./copy-code-block";

export function SelfMadeRecipes(): React.JSX.Element {
  const [copyResetKey, setCopyResetKey] = React.useState(0);
  const handleTabChange = React.useCallback(() => {
    setCopyResetKey((current) => current + 1);
  }, []);
  return (
    <section
      aria-labelledby="self-made-recipes-heading"
      data-testid="self-made-recipes"
      className="mt-10 space-y-4"
    >
      <div>
        <h2 id="self-made-recipes-heading">
          Self-made agent recipes across all transports
        </h2>
        <p className="text-sm text-ink-muted">
          Copy and run complete TypeScript, Python, and curl examples for REST,
          Streamable HTTP MCP, Standard Webhooks, Agent2Agent (A2A 0.3.0), and
          the Nech CLI.
        </p>
      </div>

      <Tabs
        defaultValue="rest"
        onValueChange={handleTabChange}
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
          <TabsPanel key={group.id} value={group.id} keepMounted>
            <Card>
              <CardHeader>
                <CardTitle as="h3">{group.title}</CardTitle>
                <CardDescription>{group.summary}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-1 text-xs text-ink-muted">
                  <p className="m-0 font-mono text-ink">
                    {group.endpointSummary}
                  </p>
                  <p className="m-0">{group.authNote}</p>
                </div>

                <Tabs
                  defaultValue="typescript"
                  onValueChange={handleTabChange}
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
                    <TabsPanel
                      key={tab.language}
                      value={tab.language}
                      keepMounted
                    >
                      <CopyCodeBlock
                        label={`${group.title} (${tab.label})`}
                        language={tab.language}
                        code={tab.code}
                        resetKey={copyResetKey}
                        testId={`recipe-code-${group.id}-${tab.language}`}
                      />
                    </TabsPanel>
                  ))}
                </Tabs>
              </CardContent>
            </Card>
          </TabsPanel>
        ))}
      </Tabs>
    </section>
  );
}
