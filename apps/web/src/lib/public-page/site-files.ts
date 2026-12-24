import { NECH_WEBSITE_URL } from "@nech/contracts";
import type { PublicPath } from "../../content/public-paths";
import { PUBLIC_PATHS } from "../../content/registry";
import { publicPage } from "./page";
import { hasFullFile, pageMarkdown } from "./page-markdown";

export interface MarkdownFile {
  readonly body: string;
  readonly canonical: string;
}

function filesOf(
  path: PublicPath,
): readonly (readonly [string, MarkdownFile])[] {
  const page = publicPage(path);
  const name = path === "/" ? "home" : `page${path}`;
  const canonical = `${NECH_WEBSITE_URL}${path}`;
  const copy = { body: pageMarkdown(page), canonical };
  return hasFullFile(page.document)
    ? [
        [name, copy],
        [`${name}/full`, { body: pageMarkdown(page, "full"), canonical }],
      ]
    : [[name, copy]];
}

export function markdownFiles(): ReadonlyMap<string, MarkdownFile> {
  return new Map(PUBLIC_PATHS.flatMap(filesOf));
}
