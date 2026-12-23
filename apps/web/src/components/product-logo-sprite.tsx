import { AGENT_PRESET_SLUGS } from "@nech/contracts";
import { HarnessIcon, LinkSiteIcon } from "@nech/ui";
import { productLogoId } from "./product-logo";

export function ProductLogoSprite() {
  return (
    <svg aria-hidden="true" className="absolute size-0 overflow-hidden">
      {AGENT_PRESET_SLUGS.map((slug) => (
        <symbol key={slug} id={productLogoId(slug)}>
          <HarnessIcon harness={slug} />
        </symbol>
      ))}
      <symbol id={productLogoId("github")}>
        <LinkSiteIcon href="https://github.com" />
      </symbol>
    </svg>
  );
}
