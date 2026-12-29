"use client";
import { formatWorkspaceUrl } from "@nech/contracts";
import {
  Avatar,
  AvatarFallback,
  Badge,
  Menu,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuSeparator,
  MenuTrigger,
} from "@nech/ui";
import {
  Check,
  ChevronDown,
  Grid2x2,
  Info,
  Pencil,
  Plus,
  UserPlus,
} from "lucide-react";
import { initialsFor } from "../../lib/shared";
import { usePagePush, useLeavePage } from "./page-leave";
import type { WorkspaceMenuProps } from "./workspace-menu";

export function WorkspaceMenuItems({
  view,
  variant,
  onNavigate,
  setInviteOpen,
  setDetailsOpen,
  setRenameOpen,
  setCreateOpen,
}: WorkspaceMenuProps & {
  readonly setInviteOpen: (open: boolean) => void;
  readonly setDetailsOpen: (open: boolean) => void;
  readonly setRenameOpen: (open: boolean) => void;
  readonly setCreateOpen: (open: boolean) => void;
}) {
  const workspaceUrl = formatWorkspaceUrl(view.workspace.slug);
  const isOwner = view.viewer.role === "owner";
  const push = usePagePush();
  const leave = useLeavePage();
  return (
    <Menu>
      {variant === "rail" ? (
        <MenuTrigger
          data-testid="rail-workspace-menu-trigger"
          className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-md text-sidebar-ink hover:bg-sidebar-hover"
        >
          <Avatar
            aria-hidden="true"
            className="h-8 w-8 border-sidebar-border bg-accent text-accent-ink"
          >
            <AvatarFallback>{initialsFor(view.workspace.name)}</AvatarFallback>
          </Avatar>
          <span className="sr-only">
            Workspace menu for {view.workspace.name}
          </span>
        </MenuTrigger>
      ) : (
        <MenuTrigger
          data-testid="workspace-menu-trigger"
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-left text-sidebar-ink hover:bg-sidebar-hover"
        >
          <Avatar
            aria-hidden="true"
            className="h-7 w-7 shrink-0 border-sidebar-border bg-accent text-accent-ink"
          >
            <AvatarFallback>{initialsFor(view.workspace.name)}</AvatarFallback>
          </Avatar>
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1">
              <span className="truncate text-sm font-semibold text-sidebar-ink">
                {view.workspace.name}
              </span>
              <ChevronDown
                className="h-3.5 w-3.5 shrink-0 text-sidebar-muted"
                aria-hidden="true"
              />
            </span>
            <span className="block truncate font-mono text-[11px] text-sidebar-muted">
              {workspaceUrl}
            </span>
          </span>
        </MenuTrigger>
      )}

      <MenuContent
        side={variant === "rail" ? "right" : "bottom"}
        align="start"
        className="w-72"
        data-testid="workspace-menu-content"
      >
        <div className="px-2.5 py-2">
          <div className="flex items-center justify-between gap-2">
            <p className="truncate text-sm font-semibold text-ink">
              {view.workspace.name}
            </p>
            <Badge tone="accent">{view.viewer.role}</Badge>
          </div>
          <p className="mt-0.5 truncate font-mono text-xs text-ink-muted">
            {workspaceUrl}
          </p>
        </div>

        <MenuSeparator />

        <MenuGroup>
          <MenuGroupLabel>Switch workspace</MenuGroupLabel>
          {view.memberships.map((ws) => {
            const isCurrent = ws.workspaceId === view.workspace.id;
            return (
              <MenuItem
                key={ws.workspaceId}
                value={`ws:${ws.workspaceId}`}
                label={`${ws.workspaceName} /w/${ws.workspaceSlug}`}
                data-testid={`workspace-switch-item-${ws.workspaceSlug}`}
                onSelect={() => {
                  onNavigate?.();
                  if (!isCurrent) {
                    push(`/w/${encodeURIComponent(ws.workspaceSlug)}`);
                  }
                }}
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium text-ink">
                    {ws.workspaceName}
                  </span>
                  <span className="block truncate font-mono text-[11px] text-ink-muted">
                    /w/{ws.workspaceSlug}
                  </span>
                </span>
                {isCurrent ? (
                  <Check
                    className="h-4 w-4 shrink-0 text-accent"
                    aria-hidden="true"
                  />
                ) : null}
              </MenuItem>
            );
          })}
        </MenuGroup>

        <MenuSeparator />

        <MenuGroup>
          <MenuGroupLabel>Workspace</MenuGroupLabel>
          {view.viewer.canManageWorkspace ? (
            <MenuItem
              value="action:invite"
              label="Invite people"
              data-testid="workspace-menu-invite"
              onSelect={() => setInviteOpen(true)}
            >
              <span className="flex items-center gap-2">
                <UserPlus
                  className="h-4 w-4 text-ink-muted"
                  aria-hidden="true"
                />
                <span>Invite people</span>
              </span>
            </MenuItem>
          ) : null}
          {isOwner ? (
            <MenuItem
              value="action:rename"
              label="Rename workspace"
              data-testid="workspace-menu-rename"
              onSelect={() => setRenameOpen(true)}
            >
              <span className="flex items-center gap-2">
                <Pencil className="h-4 w-4 text-ink-muted" aria-hidden="true" />
                <span>Rename workspace</span>
              </span>
            </MenuItem>
          ) : null}
          <MenuItem
            value="action:details"
            label="Workspace details"
            data-testid="workspace-menu-details"
            onSelect={() => setDetailsOpen(true)}
          >
            <span className="flex items-center gap-2">
              <Info className="h-4 w-4 text-ink-muted" aria-hidden="true" />
              <span>Workspace details</span>
            </span>
          </MenuItem>
          <MenuItem
            value="action:create"
            label="Create workspace"
            data-testid="workspace-menu-create"
            onSelect={() => leave(() => setCreateOpen(true))}
          >
            <span className="flex items-center gap-2">
              <Plus className="h-4 w-4 text-ink-muted" aria-hidden="true" />
              <span>Create workspace</span>
            </span>
          </MenuItem>
          <MenuItem
            value="action:directory"
            label="All workspaces"
            data-testid="workspace-menu-directory"
            onSelect={() => {
              onNavigate?.();
              push("/onboarding");
            }}
          >
            <span className="flex items-center gap-2">
              <Grid2x2 className="h-4 w-4 text-ink-muted" aria-hidden="true" />
              <span>All workspaces</span>
            </span>
          </MenuItem>
        </MenuGroup>
      </MenuContent>
    </Menu>
  );
}
