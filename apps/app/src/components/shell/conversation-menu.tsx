"use client";

import {
  CompactButton,
  Menu,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuSeparator,
  MenuTrigger,
} from "@nech/ui";
import {
  ArrowLeftRight,
  ClipboardCheck,
  Link2,
  MoreHorizontal,
  RotateCcw,
  Settings,
  ShieldCheck,
} from "lucide-react";
import Link from "next/link";
import type * as React from "react";

export interface ConversationMenuProps {
  readonly triggerRef: React.Ref<HTMLButtonElement>;
  readonly name: string;
  readonly kind: string;
  readonly members: string;
  readonly purpose: string;
  readonly workHref: string | null;
  readonly policyHref: string | null;
  readonly onShare: (() => void) | null;
  readonly onSync: (() => void) | null;
  readonly onSettings: (() => void) | null;
  readonly onRefresh: () => void;
}

const ITEM_CLASS = "justify-start";
const ICON_CLASS = "h-4 w-4 shrink-0 text-ink-muted";

export function ConversationMenu({
  triggerRef,
  name,
  kind,
  members,
  purpose,
  workHref,
  policyHref,
  onShare,
  onSync,
  onSettings,
  onRefresh,
}: ConversationMenuProps): React.JSX.Element {
  return (
    <Menu>
      <MenuTrigger
        ref={triggerRef}
        render={
          <CompactButton variant="ghost" size="bar-icon" aria-label="More">
            <MoreHorizontal
              aria-hidden="true"
              className="h-4 w-4 touch:h-5 touch:w-5"
            />
          </CompactButton>
        }
      />
      <MenuContent align="end" className="w-72 max-w-[calc(100vw-1rem)]">
        <MenuGroup>
          <MenuGroupLabel className="font-normal [overflow-wrap:anywhere]">
            <span className="block text-sm font-semibold text-ink">{name}</span>
            <span className="block">{kind}</span>
            <span className="block">{members}</span>
            {purpose === "" ? null : (
              <span className="mt-1 line-clamp-4 text-ink-secondary">
                {purpose}
              </span>
            )}
          </MenuGroupLabel>
          <MenuSeparator />
          {workHref === null ? null : (
            <MenuItem className={ITEM_CLASS} render={<Link href={workHref} />}>
              <ClipboardCheck className={ICON_CLASS} aria-hidden="true" />
              Work
            </MenuItem>
          )}
          {onShare === null ? null : (
            <MenuItem className={ITEM_CLASS} onSelect={onShare}>
              <Link2 className={ICON_CLASS} aria-hidden="true" />
              Share {name}
            </MenuItem>
          )}
          {onSettings === null ? null : (
            <MenuItem className={ITEM_CLASS} onSelect={onSettings}>
              <Settings className={ICON_CLASS} aria-hidden="true" />
              Channel settings
            </MenuItem>
          )}
          {onSync ? (
            <MenuItem className={ITEM_CLASS} onSelect={onSync}>
              <ArrowLeftRight className={ICON_CLASS} aria-hidden="true" />{" "}
              Channel sync
            </MenuItem>
          ) : null}
          {policyHref === null ? null : (
            <MenuItem
              className={ITEM_CLASS}
              render={<Link href={policyHref} />}
            >
              <ShieldCheck className={ICON_CLASS} aria-hidden="true" />
              Policy
            </MenuItem>
          )}
          <MenuItem className={ITEM_CLASS} onSelect={onRefresh}>
            <RotateCcw className={ICON_CLASS} aria-hidden="true" />
            Refresh
          </MenuItem>
        </MenuGroup>
      </MenuContent>
    </Menu>
  );
}
