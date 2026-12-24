import type { SelfMadeRecipeGroup } from "../../lib/agent-guides";
import { recipeId } from "../../lib/public-page/ids";
import { GuideText } from "./guide-text";

export function RecipeIntro({
  id,
  title,
  summary,
  endpointSummary,
  authNote,
}: SelfMadeRecipeGroup) {
  return (
    <>
      <h3 id={recipeId(id)}>{title}</h3>
      <p className="mt-1.5">
        <GuideText text={summary} />
      </p>
      <ul className="docs-handle mb-3 space-y-1">
        {endpointSummary.split(" · ").map((endpoint) => (
          <li key={endpoint}>{endpoint}</li>
        ))}
      </ul>
      <p className="text-ink-muted">
        <GuideText text={authNote} />
      </p>
    </>
  );
}
