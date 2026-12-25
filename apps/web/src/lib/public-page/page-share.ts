import {
  getShareImage,
  NECH_WEBSITE_URL,
  type AgentPresetSlug,
} from "@nech/contracts";
import type { PublicDocument } from "../../content/public-document";
import type { PublicPath } from "../../content/public-paths";
import { PUBLIC_PATHS, publicDocument } from "../../content/registry";

export type InnerDocument = Exclude<
  PublicDocument,
  { readonly family: "home" }
>;

const SCENE_PICTURES = {
  plugged: "A yellow cord comes from the side into a brass socket.",
  joined: "A white cord joins two brass sockets.",
  looped: "A pale cord hangs in a loop and ends in a brass socket.",
  rail: "A green cord runs down behind three brass sockets.",
  straight: "One white cord hangs straight.",
} as const;

export type PageSceneId = keyof typeof SCENE_PICTURES;

const PAGE_KINDS = {
  about: { kind: "About", scene: "plugged" },
  support: { kind: "Help", scene: "plugged" },
  hub: { kind: "Overview", scene: "plugged" },
  post: { kind: "Update", scene: "plugged" },
  comparison: { kind: "Comparison", scene: "joined" },
  docs: { kind: "Docs", scene: "looped" },
  reference: { kind: "Docs", scene: "looped" },
  changelog: { kind: "What is new", scene: "rail" },
  legal: { kind: "Legal", scene: "straight" },
} as const satisfies Record<
  Exclude<InnerDocument["family"], "guide">,
  { readonly kind: string; readonly scene: PageSceneId }
>;

interface PageShare {
  readonly kind: string;
  readonly scene: PageSceneId | AgentPresetSlug;
  readonly picture: string;
}

export function pageShare(document: InnerDocument): PageShare {
  if (document.family === "guide")
    return {
      kind: "Guide",
      scene: document.agent,
      picture: getShareImage(document.agent).picture,
    };
  const { kind, scene } = PAGE_KINDS[document.family];
  return { kind, scene, picture: SCENE_PICTURES[scene] };
}

export function pageShareImage({
  path,
  document,
}: {
  readonly path: PublicPath;
  readonly document: InnerDocument;
}) {
  const { title } = document;
  const { kind, picture } = pageShare(document);
  return {
    url: `${NECH_WEBSITE_URL}/share/pages${path}`,
    alt: `${kind}. ${title}${title.endsWith("?") ? "" : "."} ${picture}`,
  };
}

export const INNER_PAGES: ReadonlyMap<PublicPath, InnerDocument> = new Map(
  PUBLIC_PATHS.flatMap((path) => {
    const document = publicDocument(path);
    return document.family === "home" ? [] : [[path, document] as const];
  }),
);
