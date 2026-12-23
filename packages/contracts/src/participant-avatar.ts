import { resolveAgentHarness, type HarnessIconId } from "./harness-catalog";

export type AvatarSurface = "member" | "guest";
export type ParticipantAvatarSenderKind =
  "human" | "agent" | "service" | "external_contact";

export const HUMAN_AVATAR_TONE_IDS = [
  "terracotta",
  "amber",
  "rose",
  "ochre",
  "coral",
  "plum",
] as const;

export type HumanAvatarToneId = (typeof HUMAN_AVATAR_TONE_IDS)[number];

export interface ParticipantAvatarInput {
  readonly participantId?: string | null | undefined;
  readonly displayName: string;
  readonly senderKind: ParticipantAvatarSenderKind | undefined;
  readonly primaryProvider?: string | null | undefined;
  readonly senderHarness?: string | null | undefined;
  readonly surface?: AvatarSurface | undefined;
}

export type ParticipantAvatarSpec =
  | {
      readonly shape: "circle";
      readonly variant: "human";
      readonly initials: string;
      readonly toneId: HumanAvatarToneId | "guest_neutral";
    }
  | {
      readonly shape: "circle";
      readonly variant: "external_contact";
      readonly genericGlyph: "globe";
    }
  | {
      readonly shape: "rounded_square";
      readonly variant: "agent" | "service";
      readonly baseIconId: HarnessIconId | null;
      readonly cornerIconId: HarnessIconId | null;
      readonly genericGlyph: "bot" | "cog";
      readonly surface: AvatarSurface;
    };

const GRAPHEME_CLUSTER_RE =
  /(?:[\u{1F1E6}-\u{1F1FF}]{2}|\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?)*|[^\p{Control}\p{Format}\p{Mark}\s]\p{Mark}*)/gu;
const VISIBLE_CLUSTER_RE = /[^\p{Control}\p{Format}\p{Mark}\s]/u;
const GRAPHEME_SEGMENTER =
  typeof Intl !== "undefined" && typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter("en", { granularity: "grapheme" })
    : null;

function stripDisallowedInitialsChars(raw: string): string {
  let out = "";
  for (const ch of raw) {
    const cp = ch.codePointAt(0);
    if (cp === undefined) continue;
    if (
      cp <= 0x1f ||
      (cp >= 0x7f && cp <= 0x9f) ||
      cp === 0x061c ||
      cp === 0x200b ||
      cp === 0x200c ||
      cp === 0x200e ||
      cp === 0x200f ||
      (cp >= 0x2028 && cp <= 0x202e) ||
      (cp >= 0x2060 && cp <= 0x206f) ||
      (cp >= 0xd800 && cp <= 0xdfff) ||
      cp === 0xfeff ||
      (cp >= 0xe0000 && cp <= 0xe0fff)
    ) {
      continue;
    }
    out += ch;
  }
  return out;
}

function splitGraphemes(word: string): readonly string[] {
  const rawClusters =
    GRAPHEME_SEGMENTER !== null
      ? Array.from(GRAPHEME_SEGMENTER.segment(word), (part) => part.segment)
      : (word.match(GRAPHEME_CLUSTER_RE) ?? Array.from(word));
  return rawClusters.filter((cluster) => VISIBLE_CLUSTER_RE.test(cluster));
}

export function extractAvatarInitials(displayName: string): string {
  const cleaned = stripDisallowedInitialsChars(displayName).trim();
  if (cleaned === "") return "?";
  const words = cleaned
    .split(/\s+/)
    .map(splitGraphemes)
    .filter((clusters) => clusters.length > 0);
  if (words.length === 0) return "?";
  const firstClusters = words[0];
  if (firstClusters === undefined) return "?";
  if (words.length >= 2) {
    const secondClusters = words[1] ?? [];
    const a = firstClusters[0] ?? "";
    const b = secondClusters[0] ?? "";
    const combined = `${a}${b}`.toUpperCase();
    return combined === "" ? "?" : combined;
  }
  const combined = firstClusters.slice(0, 2).join("").toUpperCase();
  return combined === "" ? "?" : combined;
}

export function selectHumanAvatarTone(seed: string): HumanAvatarToneId {
  let hash = 2166136261;
  for (const ch of seed) {
    const cp = ch.codePointAt(0);
    if (cp === undefined) continue;
    hash ^= cp;
    hash = Math.imul(hash, 16777619);
  }
  const index = (hash >>> 0) % HUMAN_AVATAR_TONE_IDS.length;
  return HUMAN_AVATAR_TONE_IDS[index] ?? "terracotta";
}

function resolveNonCustomCatalogIconId(
  raw: string | null | undefined,
): HarnessIconId | null {
  const entry = resolveAgentHarness(raw);
  if (entry === undefined || entry.category === "custom") {
    return null;
  }
  return entry.iconId;
}

export function resolveParticipantAvatarSpec(
  input: ParticipantAvatarInput,
): ParticipantAvatarSpec {
  const surface: AvatarSurface = input.surface ?? "member";
  switch (input.senderKind) {
    case undefined:
    case "human": {
      const seed =
        input.participantId?.trim() || input.displayName.trim() || "?";
      return {
        shape: "circle",
        variant: "human",
        initials: extractAvatarInitials(input.displayName),
        toneId:
          surface === "guest" ? "guest_neutral" : selectHumanAvatarTone(seed),
      };
    }
    case "external_contact":
      return {
        shape: "circle",
        variant: "external_contact",
        genericGlyph: "globe",
      };
    case "agent":
    case "service": {
      const genericGlyph = input.senderKind === "agent" ? "bot" : "cog";
      if (surface === "guest") {
        return {
          shape: "rounded_square",
          variant: input.senderKind,
          baseIconId: null,
          cornerIconId: null,
          genericGlyph,
          surface: "guest",
        };
      }
      const providerIconId = resolveNonCustomCatalogIconId(
        input.primaryProvider,
      );
      const harnessIconId = resolveNonCustomCatalogIconId(input.senderHarness);
      if (providerIconId === null) {
        return {
          shape: "rounded_square",
          variant: input.senderKind,
          baseIconId: harnessIconId,
          cornerIconId: null,
          genericGlyph,
          surface: "member",
        };
      }
      return {
        shape: "rounded_square",
        variant: input.senderKind,
        baseIconId: providerIconId,
        cornerIconId:
          harnessIconId !== null && harnessIconId !== providerIconId
            ? harnessIconId
            : null,
        genericGlyph,
        surface: "member",
      };
    }
    default: {
      const unhandled: never = input.senderKind;
      return unhandled;
    }
  }
}
