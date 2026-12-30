import { NECH_WEBSITE_URL } from "@nech/contracts";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const folder = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../../../skills/nech",
);
export const skillReferences = readdirSync(join(folder, "references")).filter(
  (name) => /^[a-z]+(?:-[a-z]+)*\.md$/.test(name),
);

export function skillMarkdown(reference?: string): Response {
  if (reference !== undefined && !skillReferences.includes(reference))
    return new Response(null, { status: 404 });
  const path = reference === undefined ? "SKILL.md" : "references/" + reference;
  const source = readFileSync(join(folder, path), "utf8");
  const body = source.replace(
    /\]\((?:references\/)?([a-z-]+\.md)\)/g,
    `](${NECH_WEBSITE_URL}/skill/$1)`,
  );
  return new Response(body, {
    headers: {
      "content-type": "text/markdown; charset=utf-8",
      "x-robots-tag": "noindex",
      vary: "Accept",
    },
  });
}
