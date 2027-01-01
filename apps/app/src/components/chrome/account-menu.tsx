"use client";

import {
  Avatar,
  AvatarFallback,
  buttonVariants,
  cn,
  Menu,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuItemIndicator,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
  useColorScheme,
  useSendKey,
  type ColorSchemeValue,
  type SendKey,
} from "@nech/ui";
import { Check, LogOut } from "lucide-react";
import type * as React from "react";
import { initialsFor } from "../../lib/shared";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { usePagePush, useLeavePage } from "./page-leave";

export const COLOR_SCHEMES: readonly {
  readonly value: ColorSchemeValue;
  readonly label: string;
}[] = [
  { value: "system", label: "Same as device" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

export const SEND_KEYS: readonly {
  readonly value: SendKey;
  readonly label: string;
}[] = [
  { value: "enter", label: "Enter" },
  { value: "mod-enter", label: "Cmd or Ctrl + Enter" },
];

export function AccountMenu({
  viewer,
  signingOut,
  onSignOut,
  variant,
  profileHref,
}: {
  readonly viewer: WorkspaceShellView["viewer"];
  readonly signingOut: boolean;
  readonly onSignOut: () => Promise<void>;
  readonly variant: "sidebar" | "rail" | React.ReactElement;
  readonly profileHref?: string;
}): React.JSX.Element {
  const leave = useLeavePage();
  const push = usePagePush();
  const [scheme, setScheme] = useColorScheme();
  const [sendKey, setSendKey] = useSendKey();
  return (
    <Menu>
      {typeof variant !== "string" ? (
        variant
      ) : (
        <MenuTrigger
          className={cn(
            buttonVariants({ variant: "sidebar", size: "sm" }),
            "h-auto min-w-0 gap-2.5 px-2 py-1.5",
            variant === "rail" ? "w-auto justify-center" : "flex-1",
          )}
        >
          <Avatar
            aria-hidden="true"
            className="h-8 w-8 border-sidebar-border bg-accent text-accent-ink"
          >
            <AvatarFallback>{initialsFor(viewer.displayName)}</AvatarFallback>
          </Avatar>
          {variant === "sidebar" ? (
            <span className="min-w-0 text-left">
              <span className="block truncate text-xs font-semibold text-sidebar-ink">
                {viewer.displayName}
              </span>
              <span className="block truncate text-xs text-sidebar-muted">
                @{viewer.handle}
              </span>
            </span>
          ) : null}
          <span className="sr-only">Account menu</span>
        </MenuTrigger>
      )}
      <MenuContent>
        {profileHref ? (
          <>
            <MenuItem onSelect={() => push(profileHref)}>Your profile</MenuItem>
            <MenuSeparator />
          </>
        ) : null}
        <MenuGroup>
          <MenuGroupLabel>Theme</MenuGroupLabel>
          <MenuRadioGroup
            value={scheme}
            onValueChange={(next) => {
              const chosen = COLOR_SCHEMES.find(({ value }) => value === next);
              if (chosen !== undefined) setScheme(chosen.value);
            }}
          >
            {COLOR_SCHEMES.map(({ value, label }) => (
              <MenuRadioItem key={value} value={value}>
                {label}
                <MenuItemIndicator>
                  <Check className="h-4 w-4" aria-hidden="true" />
                </MenuItemIndicator>
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </MenuGroup>
        <MenuSeparator />
        <MenuGroup>
          <MenuGroupLabel>Send a Message with</MenuGroupLabel>
          <MenuRadioGroup
            value={sendKey}
            onValueChange={(next) => {
              const chosen = SEND_KEYS.find(({ value }) => value === next);
              if (chosen !== undefined) setSendKey(chosen.value);
            }}
          >
            {SEND_KEYS.map(({ value, label }) => (
              <MenuRadioItem key={value} value={value}>
                {label}
                <MenuItemIndicator>
                  <Check className="h-4 w-4" aria-hidden="true" />
                </MenuItemIndicator>
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </MenuGroup>
        <MenuSeparator />
        <MenuItem
          disabled={signingOut}
          onSelect={() => leave(() => void onSignOut())}
        >
          Sign out
          <LogOut className="h-4 w-4" aria-hidden="true" />
        </MenuItem>
      </MenuContent>
    </Menu>
  );
}
