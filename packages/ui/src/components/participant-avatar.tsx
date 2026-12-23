import {
  resolveParticipantAvatarSpec,
  type AvatarSurface,
  type HumanAvatarToneId,
  type ParticipantAvatarSenderKind,
} from "@nech/contracts";
import { Bot, Cog, Globe } from "lucide-react";
import { cn } from "../lib/cn";
import { HarnessIcon } from "./harness-icon";
import { getBrandIconTheme } from "./harness-icons";

export type ParticipantAvatarSize = "xs" | "sm" | "md" | "lg";

export interface ParticipantAvatarProps {
  readonly participantId?: string | null | undefined;
  readonly displayName: string;
  readonly senderKind?: ParticipantAvatarSenderKind | undefined;
  readonly primaryProvider?: string | null | undefined;
  readonly senderHarness?: string | null | undefined;
  readonly surface?: AvatarSurface | undefined;
  readonly size?: ParticipantAvatarSize | undefined;
  readonly className?: string | undefined;
}

const HUMAN_TONE_CLASSES: Readonly<
  Record<HumanAvatarToneId | "guest_neutral", string>
> = {
  terracotta: "bg-avatar-terracotta-bg text-avatar-terracotta-ink border-edge",
  amber: "bg-avatar-amber-bg text-avatar-amber-ink border-edge",
  rose: "bg-avatar-rose-bg text-avatar-rose-ink border-edge",
  ochre: "bg-avatar-ochre-bg text-avatar-ochre-ink border-edge",
  coral: "bg-avatar-coral-bg text-avatar-coral-ink border-edge",
  plum: "bg-avatar-plum-bg text-avatar-plum-ink border-edge",
  guest_neutral: "bg-surface-subtle text-ink-secondary border-edge",
};

interface AvatarSizeTokens {
  readonly box: string;
  readonly squareRadius: string;
  readonly text: string;
  readonly glyph: string;
  readonly pipBox: string;
  readonly pipGlyph: string;
}

const SIZE_TOKENS: Readonly<Record<ParticipantAvatarSize, AvatarSizeTokens>> = {
  xs: {
    box: "h-5 w-5",
    squareRadius: "rounded-md",
    text: "text-[9px]",
    glyph: "h-3 w-3",
    pipBox: "h-3 w-3 -bottom-0.5 -right-0.5",
    pipGlyph: "h-2 w-2",
  },
  sm: {
    box: "h-6 w-6",
    squareRadius: "rounded-md",
    text: "text-[10px]",
    glyph: "h-3.5 w-3.5",
    pipBox: "h-3.5 w-3.5 -bottom-0.5 -right-0.5",
    pipGlyph: "h-2.5 w-2.5",
  },
  md: {
    box: "h-8 w-8",
    squareRadius: "rounded-lg",
    text: "text-xs",
    glyph: "h-4 w-4",
    pipBox: "h-4 w-4 -bottom-1 -right-1",
    pipGlyph: "h-2.5 w-2.5",
  },
  lg: {
    box: "h-9 w-9",
    squareRadius: "rounded-lg",
    text: "text-xs",
    glyph: "h-4.5 w-4.5",
    pipBox: "h-4.5 w-4.5 -bottom-1 -right-1",
    pipGlyph: "h-3 w-3",
  },
};

export function ParticipantAvatar({
  participantId,
  displayName,
  senderKind,
  primaryProvider,
  senderHarness,
  surface = "member",
  size = "md",
  className,
}: ParticipantAvatarProps) {
  const spec = resolveParticipantAvatarSpec({
    participantId,
    displayName,
    senderKind,
    primaryProvider,
    senderHarness,
    surface,
  });
  const tokens = SIZE_TOKENS[size];

  switch (spec.variant) {
    case "human":
      return (
        <span
          aria-hidden="true"
          data-avatar-variant="human"
          data-avatar-shape="circle"
          data-avatar-tone={spec.toneId}
          data-avatar-surface={surface}
          className={cn(
            "relative inline-flex shrink-0 select-none items-center justify-center rounded-full border font-semibold uppercase tracking-wide",
            tokens.box,
            tokens.text,
            HUMAN_TONE_CLASSES[spec.toneId],
            className,
          )}
        >
          {spec.initials}
        </span>
      );

    case "external_contact":
      return (
        <span
          aria-hidden="true"
          data-avatar-variant="external_contact"
          data-avatar-shape="circle"
          data-avatar-surface={surface}
          className={cn(
            "relative inline-flex shrink-0 select-none items-center justify-center rounded-full border border-edge bg-surface-subtle text-ink-secondary",
            tokens.box,
            className,
          )}
        >
          <Globe className={tokens.glyph} aria-hidden="true" />
        </span>
      );

    case "agent":
    case "service": {
      const baseTheme =
        spec.baseIconId !== null ? getBrandIconTheme(spec.baseIconId) : null;
      const cornerTheme =
        spec.cornerIconId !== null
          ? getBrandIconTheme(spec.cornerIconId)
          : null;
      const baseStyle =
        baseTheme !== null
          ? {
              backgroundColor: baseTheme.tileBg,
              borderColor: baseTheme.tileBorder,
              color: baseTheme.tileFg,
            }
          : undefined;
      return (
        <span
          aria-hidden="true"
          data-avatar-variant={spec.variant}
          data-avatar-shape="rounded_square"
          data-avatar-surface={spec.surface}
          data-avatar-base-icon={spec.baseIconId ?? spec.genericGlyph}
          data-avatar-corner-icon={spec.cornerIconId ?? undefined}
          style={baseStyle}
          className={cn(
            "relative inline-flex shrink-0 select-none items-center justify-center border",
            tokens.box,
            tokens.squareRadius,
            baseTheme === null &&
              "border-edge bg-surface-subtle text-ink-secondary",
            className,
          )}
        >
          {spec.baseIconId !== null ? (
            <HarnessIcon
              iconId={spec.baseIconId}
              colorMode="monochrome"
              surface="member"
              className={tokens.glyph}
            />
          ) : spec.genericGlyph === "bot" ? (
            <Bot className={tokens.glyph} aria-hidden="true" />
          ) : (
            <Cog className={tokens.glyph} aria-hidden="true" />
          )}
          {spec.cornerIconId !== null && cornerTheme !== null ? (
            <span
              data-avatar-corner-badge={spec.cornerIconId}
              style={{ borderColor: cornerTheme.tileBorder }}
              className={cn(
                "absolute flex items-center justify-center rounded-full border bg-surface shadow-xs",
                tokens.pipBox,
              )}
            >
              <HarnessIcon
                iconId={spec.cornerIconId}
                colorMode="brand"
                surface="member"
                className={tokens.pipGlyph}
              />
            </span>
          ) : null}
        </span>
      );
    }

    default: {
      const unhandled: never = spec;
      return unhandled;
    }
  }
}
