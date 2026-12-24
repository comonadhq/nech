export const FRAME_IDS = [
  "text",
  "next-page",
  "page-band-title",
  "footer-product",
  "footer-docs",
  "footer-compare",
  "footer-company",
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

export function topicId(topic: string): string {
  return `topic-${headingId(topic)}`;
}
