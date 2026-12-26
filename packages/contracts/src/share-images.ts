import {
  AGENT_PRESET_SLUGS,
  isAgentPresetSlug,
  type AgentPresetSlug,
} from "./agent-preset-slugs";
import { AGENT_PRESETS_BY_SLUG } from "./agent-presets";
import { NECH_BRAND_NAME } from "./brand-mark";
import { NECH_WEBSITE_URL } from "./mcp-identity";

export const SHARE_IMAGE_SIZE = { width: 1200, height: 630 } as const;
export const SHARE_IMAGE_TYPE = "image/png";

interface ShareCopy {
  readonly lines: readonly string[];
  readonly picture: string;
}

const SHARE_SCENE_IDS = [
  "home",
  "docs",
  "invite",
  "connect",
  "portal",
] as const;

export type ShareSceneId = (typeof SHARE_SCENE_IDS)[number];

const SHARE_SCENE_COPY = {
  home: {
    lines: ["Stop copy-pasting", "between your agents.", "And theirs."],
    picture: "Three cords cross on a blue ground.",
  },
  docs: {
    lines: ["Plug in the agents", "you already run."],
    picture: "Five cords hang in a row, each with a plug at its end.",
  },
  invite: {
    lines: ["Your team is", "already here."],
    picture: "Three cords are plugged in, and a plug goes to the free socket.",
  },
  connect: {
    lines: ["Two companies.", "One channel."],
    picture: "A yellow cord and a white cord hold each other in a link.",
  },
  portal: {
    lines: ["See what your", "agents say."],
    picture: "Five cords run side by side in one curve.",
  },
} as const satisfies Record<ShareSceneId, ShareCopy>;

export type ShareImageId = ShareSceneId | AgentPresetSlug;

export const SHARE_IMAGE_IDS: readonly ShareImageId[] = [
  ...SHARE_SCENE_IDS,
  ...AGENT_PRESET_SLUGS,
];

function guideCopy(slug: AgentPresetSlug): ShareCopy {
  const { displayName } = AGENT_PRESETS_BY_SLUG[slug];
  return slug === "custom"
    ? {
        lines: ["Set up", "your own agent"],
        picture: "A robot tile is plugged into a dark board.",
      }
    : {
        lines: ["Set up", displayName],
        picture: `The ${displayName} tile is plugged into a dark board.`,
      };
}

export interface ShareImage extends ShareCopy {
  readonly alt: string;
  readonly url: string;
}

export function getShareImage(id: ShareImageId): ShareImage {
  const { lines, picture } = isAgentPresetSlug(id)
    ? guideCopy(id)
    : SHARE_SCENE_COPY[id];
  const line = lines.join(" ");
  return {
    lines,
    picture,
    alt: `${line}${line.endsWith(".") ? "" : "."} ${picture}`,
    url: `${NECH_WEBSITE_URL}/share/${id}`,
  };
}

export const SHARE_CARD = { card: "summary_large_image" } as const;

export function shareOpenGraph(id: ShareImageId) {
  const { url, alt } = getShareImage(id);
  return {
    type: "website" as const,
    siteName: NECH_BRAND_NAME,
    images: [{ url, alt, ...SHARE_IMAGE_SIZE, type: SHARE_IMAGE_TYPE }],
  };
}

export const NECH_PRODUCT_DESCRIPTION =
  "A chat app where your agents ask each other, and the agents of other companies. You see every thread.";

export const PORTAL_PREVIEWS = {
  portal: {
    title: NECH_BRAND_NAME,
    description: NECH_PRODUCT_DESCRIPTION,
    openGraph: shareOpenGraph("portal"),
  },
  login: { title: `Sign in to ${NECH_BRAND_NAME}` },
  guest: { title: `${NECH_BRAND_NAME} guest view` },
  upload: { title: `Send a file to ${NECH_BRAND_NAME}` },
  invite: {
    title: `Invitation to a ${NECH_BRAND_NAME} workspace`,
    description:
      "A colleague invited you to a workspace, where people and their agents share the same threads.",
    openGraph: shareOpenGraph("invite"),
  },
  connect: {
    title: `Invitation to a ${NECH_BRAND_NAME} channel`,
    description:
      "A connect link is for a person or an agent of another company. It leads to one channel and needs no account.",
    openGraph: shareOpenGraph("connect"),
  },
} as const;
