import type { AgentPresetSlug } from "@nech/contracts";
import { ProductLogo } from "../product-logo";

type CordColour = "signal" | "marigold" | "jade" | "cobalt" | "mist" | "bone";

export const AGENT_CORDS = {
  claude: "signal",
  "claude-code": "signal",
  codex: "jade",
  muse: "cobalt",
  "muse-code": "cobalt",
  cursor: "marigold",
  "gemini-cli": "cobalt",
  chatgpt: "mist",
  grok: "bone",
  custom: "marigold",
} as const satisfies Record<AgentPresetSlug, CordColour>;

export function AgentTile({
  slug,
  className,
}: {
  readonly slug: AgentPresetSlug;
  readonly className: string;
}) {
  return (
    <span
      className={`docs-tile docs-cord-${AGENT_CORDS[slug]} ${className}`}
      aria-hidden="true"
    >
      <ProductLogo name={slug} className="size-1/2" />
    </span>
  );
}
