export const FRAME_IDS = [
  "text",
  "next-page",
  "page-band-title",
  "footer-product",
  "footer-docs",
  "footer-compare",
  "footer-company",
  "footer-legal",
] as const;

export function headingId(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function sourceId(mark: string): string {
  return `source-${mark.toLowerCase()}`;
}

const RECIPE = "recipe-";

export function recipeId(group: string): string {
  return `${RECIPE}${group}`;
}

export function isRecipeId(id: string): boolean {
  return id.startsWith(RECIPE);
}

export function topicId(topic: string): string {
  return `topic-${headingId(topic)}`;
}
