import type { AgentPresetSlug } from "@nech/contracts";
import { cn } from "@nech/ui";

export type ProductLogoName = AgentPresetSlug | "github";

export function productLogoId(name: ProductLogoName): string {
  return `logo-${name}`;
}

export function ProductLogo({
  name,
  className,
}: {
  readonly name: ProductLogoName;
  readonly className?: string;
}) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      fill="currentColor"
      className={cn("size-[1em] shrink-0", className)}
    >
      <use href={`#${productLogoId(name)}`} />
    </svg>
  );
}
