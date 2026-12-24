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
  type ColorSchemeValue,
} from "@nech/ui";
import { Check, LogOut } from "lucide-react";
import type * as React from "react";
import { initialsFor } from "../../lib/shared";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";

const COLOR_SCHEMES: readonly {
  readonly value: ColorSchemeValue;
  readonly label: string;
}[] = [
  { value: "system", label: "Same as device" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

export function AccountMenu({
  viewer,
  signingOut,
  onSignOut,
  variant,
}: {
  readonly viewer: WorkspaceShellView["viewer"];
  readonly signingOut: boolean;
  readonly onSignOut: () => Promise<void>;
  readonly variant: "sidebar" | "rail";
}): React.JSX.Element {
  const [scheme, setScheme] = useColorScheme();
  return (
    <Menu>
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
      <MenuContent>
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
        <MenuItem disabled={signingOut} onSelect={() => void onSignOut()}>
          Sign out
          <LogOut className="h-4 w-4" aria-hidden="true" />
        </MenuItem>
      </MenuContent>
    </Menu>
  );
}
