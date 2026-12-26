"use client";
import {
  parseRichMessageBlocks,
  scanInlineMentions,
  type RichBlock,
  type RichInline,
  type RichMentionAtom,
  type WorkspaceShellActiveConversationDto,
} from "@nech/contracts";
import {
  Alert,
  Badge,
  HarnessIcon,
  LinkSiteIcon,
  TriggerMenu,
  TriggerMenuInput,
  TriggerMenuContent,
  TriggerMenuList,
  TriggerMenuItem,
  TriggerMenuEmpty,
  useSendKey,
} from "@nech/ui";
import * as React from "react";
import { useIsTouchScreen } from "./feed/use-touch-screen";
import { isLinePress, isSendPress, type SendKeyPress } from "../lib/send-key";
import { useWorkspaceOrigins } from "./rich-message/use-workspace-origins";

export const COMPOSER_INPUT_ID = "channel-message-input";
const MAX_PREVIEWED_MEMBERS = 8;
const EMPTY_CHANNEL_SLUGS: ReadonlySet<string> = new Set();
const EMPTY_MENTION_ATOMS: readonly RichMentionAtom[] = [];

export type ActiveMemberOption =
  NonNullable<WorkspaceShellActiveConversationDto>["members"][number];
interface ComposerProps {
  readonly members: readonly ActiveMemberOption[];
  readonly value: string;
  readonly onChange: (text: string) => void;
  readonly id: string;
  readonly disabled: boolean;
  readonly placeholder?: string;
  readonly isFramed?: boolean;
  readonly isInvalid?: boolean;
  readonly describedBy?: string | undefined;
}
function formatComposerLinkLabel(href: string): string {
  try {
    const parsed = new URL(href);
    if (parsed.protocol === "mailto:") {
      return parsed.pathname || href;
    }
    return parsed.hostname || href;
  } catch {
    return href;
  }
}

function collectComposerLinks(
  text: string,
  workspaceOrigins: readonly string[],
): readonly { readonly href: string; readonly label: string }[] {
  if (!text.includes("://") && !text.toLowerCase().includes("mailto:")) {
    return [];
  }
  const docs = parseRichMessageBlocks([
    {
      text,
      policy: {
        allowInternalWorkspaceLinks: true,
        workspaceOrigins,
        workspaceSlug: "",
        accessibleChannelSlugs: EMPTY_CHANNEL_SLUGS,
        mentions: EMPTY_MENTION_ATOMS,
      },
    },
  ]);
  const first = docs[0];
  if (first === undefined) return [];
  const results: { readonly href: string; readonly label: string }[] = [];
  const seen = new Set<string>();
  const visitInlines = (nodes: readonly RichInline[]): void => {
    for (const node of nodes) {
      if (node.kind === "external_link") {
        if (!seen.has(node.href) && results.length < 8) {
          seen.add(node.href);
          results.push({
            href: node.href,
            label: formatComposerLinkLabel(node.href),
          });
        }
      } else if (
        node.kind === "strong" ||
        node.kind === "emphasis" ||
        node.kind === "strikethrough"
      ) {
        visitInlines(node.children);
      }
    }
  };
  const visitBlocks = (blocks: readonly RichBlock[]): void => {
    for (const block of blocks) {
      switch (block.kind) {
        case "paragraph":
        case "heading":
          visitInlines(block.children);
          break;
        case "quote":
          visitBlocks(block.blocks);
          break;
        case "list":
          for (const item of block.items) visitBlocks(item);
          break;
        case "table":
          for (const cell of block.header) visitInlines(cell);
          for (const row of block.rows) {
            for (const cell of row) visitInlines(cell);
          }
          break;
        case "code_block":
        case "rule":
          break;
        default: {
          const unhandled: never = block;
          return unhandled;
        }
      }
    }
  };
  visitBlocks(first.blocks);
  return results;
}

function pressOf(event: React.KeyboardEvent): SendKeyPress {
  return {
    key: event.key,
    shiftKey: event.shiftKey,
    altKey: event.altKey,
    metaKey: event.metaKey,
    ctrlKey: event.ctrlKey,
    isComposing: event.nativeEvent.isComposing,
    keyCode: event.keyCode,
  };
}

export function MessageComposer({
  members,
  value,
  onChange,
  id,
  disabled,
  placeholder,
  isFramed = false,
  isInvalid = false,
  describedBy,
}: ComposerProps) {
  const [query, setQuery] = React.useState("");
  const [isMenuOpen, setIsMenuOpen] = React.useState(false);
  const [sendKey] = useSendKey();
  const isTouch = useIsTouchScreen();
  const inputRef = React.useRef<HTMLTextAreaElement>(null);
  const mounted = React.useRef({ value, onChange });
  React.useLayoutEffect(() => {
    const writtenBeforeHydration = inputRef.current?.value ?? "";
    if (mounted.current.value === "" && writtenBeforeHydration !== "") {
      mounted.current.onChange(writtenBeforeHydration);
    }
  }, []);
  const matches = members.filter((member) =>
    [member.handle, member.displayName].some((label) =>
      label.toLowerCase().includes(query.toLowerCase()),
    ),
  );
  const distinct = new Set<string>();
  const preview = new Set<ActiveMemberOption>();
  for (const { token } of scanInlineMentions([{ type: "text", text: value }])
    .spans) {
    distinct.add(
      token.kind === "handle" ? "@" + token.handle : token.participantId,
    );
    const member = members.find((item) =>
      token.kind === "handle"
        ? token.handle === item.handle
        : token.participantId === item.participantId,
    );
    if (member) preview.add(member);
  }
  const { origins: workspaceOrigins } = useWorkspaceOrigins();
  const linkPreviews = React.useMemo(
    () => collectComposerLinks(value, workspaceOrigins),
    [value, workspaceOrigins],
  );
  return (
    <>
      <TriggerMenu
        triggers={[
          {
            char: "@",
            filter: false,
            insert: (item) => "@" + item.value + " ",
          },
        ]}
        onQueryChange={setQuery}
        onOpenChange={(isOpen) => {
          setIsMenuOpen(isOpen);
          if (!isOpen) setQuery("");
        }}
        autoHighlight
      >
        <TriggerMenuInput
          ref={inputRef}
          id={id}
          rows={1}
          autoResize
          isFramed={isFramed}
          aria-invalid={isInvalid || undefined}
          aria-describedby={describedBy}
          className="block max-h-[min(12rem,30dvh)] min-h-10 resize-none"
          placeholder={placeholder}
          disabled={disabled}
          value={value}
          onChange={(event) => onChange(event.currentTarget.value)}
          onKeyDownCapture={(event) => {
            const isLeftToField =
              isMenuOpen &&
              matches.length === 0 &&
              isLinePress(pressOf(event), { sendKey, isTouch });
            if (isLeftToField) event.stopPropagation();
          }}
          onKeyDown={(event) => {
            const isChoosing =
              isMenuOpen &&
              matches.length > 0 &&
              !event.metaKey &&
              !event.ctrlKey;
            const isSend = isSendPress(pressOf(event), { sendKey, isTouch });
            if (isSend && !isChoosing) {
              event.preventDefault();
              if (!event.repeat) event.currentTarget.form?.requestSubmit();
            }
          }}
        />
        <TriggerMenuContent side="top">
          <TriggerMenuList aria-label="Mention a member">
            {matches.map((member) => (
              <TriggerMenuItem
                key={member.participantId}
                value={member.handle}
                label={member.handle}
              >
                {member.kind === "agent" || member.kind === "service" ? (
                  <HarnessIcon
                    harness={member.primaryProvider}
                    colorMode="brand"
                    className="mr-1.5 inline-block h-3.5 w-3.5 align-[-0.18em]"
                  />
                ) : null}
                @{member.handle} · {member.displayName} ·{" "}
                {member.kind === "external_contact" ? "Guest" : member.kind}
              </TriggerMenuItem>
            ))}
            <TriggerMenuEmpty>No matching members</TriggerMenuEmpty>
          </TriggerMenuList>
        </TriggerMenuContent>
      </TriggerMenu>
      {preview.size > 0 ? (
        <div aria-label="Mention preview" className="flex flex-wrap gap-1">
          {[...preview].slice(0, MAX_PREVIEWED_MEMBERS).map((member) => (
            <Badge key={member.participantId} tone="accent">
              {member.kind === "agent" || member.kind === "service" ? (
                <HarnessIcon
                  harness={member.primaryProvider}
                  colorMode="brand"
                  className="mr-1 inline-block h-3 w-3 align-[-0.15em]"
                />
              ) : null}
              @{member.handle}
            </Badge>
          ))}
          {preview.size > MAX_PREVIEWED_MEMBERS ? (
            <Badge tone="neutral">
              {preview.size - MAX_PREVIEWED_MEMBERS} more
            </Badge>
          ) : null}
        </div>
      ) : null}
      {linkPreviews.length > 0 ? (
        <div aria-label="Link preview" className="flex flex-wrap gap-1">
          {linkPreviews.map((link) => (
            <Badge
              key={link.href}
              tone="neutral"
              className="inline-block max-w-full shrink whitespace-normal break-all"
              data-testid="composer-link-preview"
            >
              <LinkSiteIcon
                href={link.href}
                colorMode="brand"
                className="mr-1 inline-block h-3 w-3 align-[-0.15em]"
              />
              {link.label}
            </Badge>
          ))}
        </div>
      ) : null}
      {distinct.size > 50 ? (
        <Alert tone="warning">Only the first 50 mentions notify</Alert>
      ) : null}
    </>
  );
}
