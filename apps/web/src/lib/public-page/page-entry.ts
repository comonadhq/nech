import type { PublicDocument } from "../../content/public-document";
import type { PublicPath } from "../../content/public-paths";
import { publicDocument } from "../../content/registry";
import { AGENT_GUIDES_BY_SLUG } from "../agent-guides";
import { longDate } from "./dates";
import { headingId } from "./ids";

export interface PageEntry {
  readonly path: PublicPath;
  readonly document: PublicDocument;
  readonly name: string;
  readonly summary: string;
  readonly facts: readonly string[];
  readonly id: string | null;
}

function factsOf(document: PublicDocument): readonly string[] {
  switch (document.family) {
    case "post":
      return [
        `Published: ${longDate(document.published)}`,
        `Topic: ${document.topic}`,
      ];
    case "comparison":
      return [`Last checked: ${longDate(document.checked)}`];
    case "guide": {
      const { categoryLabel } = AGENT_GUIDES_BY_SLUG[document.agent];
      return (document.facts ?? []).filter((fact) => fact !== categoryLabel);
    }
    case "home":
    case "about":
    case "support":
    case "legal":
    case "changelog":
    case "hub":
    case "docs":
    case "reference":
      return [];
    default:
      return document satisfies never;
  }
}

export function pageEntries(
  paths: readonly PublicPath[],
): readonly PageEntry[] {
  const topics = new Set<string>();
  return paths.map((path) => {
    const document = publicDocument(path);
    const topic = document.family === "post" ? document.topic : null;
    const isFirstOfTopic = topic !== null && !topics.has(topic);
    if (topic !== null) topics.add(topic);
    return {
      path,
      document,
      name: document.family === "guide" ? document.label : document.title,
      summary: document.summary ?? document.description,
      facts: factsOf(document),
      id: isFirstOfTopic ? `topic-${headingId(topic)}` : null,
    };
  });
}
