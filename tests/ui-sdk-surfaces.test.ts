import { describe, expect, test } from "bun:test";
import { validateDesignTokenClasses } from "../tooling/ui-sdk";

describe("UI SDK Gate for card borders", () => {
  test("[control:card-stripes] rejects left stripes on rounded or shaded surfaces", () => {
    for (const [surface, stripe] of [
      ["rounded-lg", "aria-current:border-l-2"],
      ["md:rounded-xl", "border-l-4"],
      ["rounded", "lg:hover:border-l-[3px]"],
      ["rounded-md", "border-l-accent"],
      ["rounded-xl", "border-l-outside"],
      ["bg-danger-subtle", "border-l-danger/30"],
      ["bg-surface-hover", "border-l-accent"],
      ["rounded-lg bg-danger-subtle", "border-l-danger"],
      ["bg-surface-subtle border-accent", "border-l-2"],
      ["bg-warning-subtle", "hover:!border-l-warning"],
      ["aria-current:bg-success-subtle/70", "border-l-success/50"],
    ] satisfies [string, string][]) {
      for (const list of [`${stripe} ${surface}`, `${surface} ${stripe}`]) {
        const result = validateDesignTokenClasses(
          "card.tsx",
          `<div className="${list}" />`,
        );
        expect(result.map((item) => item.tokenClass)).toEqual([stripe]);
      }
    }
  });

  test("[control:card-classes] checks composed classes together without mixing separate surfaces or alternatives", () => {
    const result = validateDesignTokenClasses(
      "feed.tsx",
      [
        'const shape = "rounded-lg";',
        "const box = <div className={shape} />;",
        'const bad = <div className={cn(shape, active && "border-l-accent")} />;',
        "const variant = <div className={plain ? shape : `${shape} border-l-4`} />;",
        'const answer = <p className={`border-l-2 border-accent bg-surface-subtle ${pane ? "p-3" : "p-4"}`} />;',
      ].join("\n"),
    );
    expect(result.map((item) => item.tokenClass)).toEqual([
      "border-l-accent",
      "border-l-4",
      "border-l-2",
    ]);
    expect(
      validateDesignTokenClasses(
        "quotes.tsx",
        [
          "<>",
          '<blockquote className="border-l-2 border-edge pl-3" />',
          '<div className="rounded-lg border border-danger/30 bg-danger-subtle" />',
          '<div className="rounded-none border-l-2 border-edge" />',
          '<aside className="border-l border-edge bg-surface" />',
          '<li className="rounded-lg border border-transparent aria-current:border-edge-strong aria-current:bg-surface-subtle" />',
          '<div className={quote ? "border-l-2 border-edge" : "rounded-lg bg-surface-subtle"} />',
          "</>",
        ].join("\n"),
      ),
    ).toEqual([]);
  });
});
