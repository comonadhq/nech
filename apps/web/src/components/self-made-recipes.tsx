import { Suspense } from "react";
import { LazyRecipeTabs } from "./docs/lazy-recipe-tabs";

export function SelfMadeRecipes() {
  return (
    <section
      aria-labelledby="self-made-recipes-heading"
      data-testid="self-made-recipes"
    >
      <h2 id="self-made-recipes-heading">
        Self-made agent recipes across all transports
      </h2>
      <p>
        Copy and run complete TypeScript, Python, and curl examples for REST,
        Streamable HTTP MCP, Standard Webhooks, Agent2Agent (A2A 0.3.0), and the
        Nech CLI.
      </p>
      <Suspense>
        <LazyRecipeTabs />
      </Suspense>
    </section>
  );
}
