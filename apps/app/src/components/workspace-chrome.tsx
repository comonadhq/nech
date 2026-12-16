"use client";
import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Alert,
  AlertTitle,
  AlertDescription,
  Avatar,
  AvatarFallback,
  Badge,
  Button,
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
  ShellFrame,
  ShellSidebar,
  useShortcut,
  useShortcutHint,
} from "@nech/ui";
import {
  Hash,
  Info,
  Lock,
  LogOut,
  MessageCircle,
  Users,
  Search,
} from "lucide-react";
import Link from "next/link";
import { useRouter, usePathname } from "next/navigation";
import {
  parseWorkspaceShellView,
  type WorkspaceShellView,
} from "../lib/workspace-shell-model";
import type { WorkspaceChromeOutcome } from "../lib/workspace-shell";
import {
  startRealtimeStreamLoop,
  type RealtimeConnectionStatus,
  type RealtimeStreamLoopHandle,
} from "../lib/realtime-client";
import {
  createRefreshConsumer,
  planRefresh,
  type RefreshConsumer,
  type RefreshContext,
  type RefreshIntent,
} from "../lib/realtime-refresh";
import {
  Input,
  Textarea,
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogContent,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogClose,
  Select,
  SelectLabel,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectList,
  SelectItem,
  Checkbox,
  Label,
  Combobox,
  ComboboxInput,
  ComboboxContent,
  ComboboxList,
  ComboboxItem,
  ComboboxChips,
  ComboboxChip,
  ComboboxChipRemove,
  ComboboxCreate,
} from "@nech/ui";
import {
  createLatestRequestGuard,
  mergePaginatedItems,
  bindCursor,
  resolveCursorForFilter,
  type BoundListCursor,
} from "../lib/list-sync";
import {
  resolveSubmissionKey,
  isAmbiguousSubmissionStatus,
  type PendingSubmissionKey,
} from "../lib/m4-client-model";
import {
  readApiErrorDto,
  initialsFor,
  readApiError,
  readJsonSafe,
} from "../lib/shared";
import {
  CreateChannelDialog,
  NewDirectMessageDialog,
  WorkspaceInvitesDialog,
  WorkspaceSwitcherDialog,
} from "./workspace-dialogs";
import { usePendingSend } from "./providers";
import { QuickSwitcher, workspaceViews } from "./quick-switcher";
import type { WorkspaceShellDirectMessageDto } from "@nech/contracts";
type Unavailable = {
  readonly status: "unavailable";
  readonly outcome: Exclude<WorkspaceChromeOutcome, { kind: "ok" }>;
};
interface Ready {
  readonly status: "ready";
  readonly sidebar: WorkspaceShellView;
  readonly viewerRole: "owner" | "admin" | "member";
}
export type WorkspaceChromeValue = { readonly workspaceSlug: string } & (
  | Unavailable
  | (Ready & {
      readonly viewer: WorkspaceShellView["viewer"];
      readonly workspace: WorkspaceShellView["workspace"];
      readonly realtimeStatus: RealtimeConnectionStatus;
      readonly refreshSidebar: () => Promise<void>;
      readonly listeners: Set<RefreshConsumer>;
    })
);
const ChromeContext = React.createContext<WorkspaceChromeValue | null>(null);
export const WorkspaceChromeProvider = ChromeContext.Provider;
export class MissingWorkspaceChromeError extends Error {
  constructor() {
    super("MissingWorkspaceChromeError");
    this.name = "MissingWorkspaceChromeError";
  }
}
export function useWorkspaceChrome() {
  const value = React.useContext(ChromeContext);
  if (value === null) throw new MissingWorkspaceChromeError();
  return value;
}
export function useWorkspaceEvent(
  intents: readonly RefreshIntent[],
  handler: (matched: ReadonlySet<RefreshIntent>) => void,
  context: RefreshContext = {},
) {
  const chrome = useWorkspaceChrome();
  const listeners = chrome.status === "ready" ? chrome.listeners : null;
  const current = React.useRef({ intents, handler, context });
  React.useLayoutEffect(() => {
    current.current = { intents, handler, context };
  });
  React.useEffect(() => {
    if (!listeners) return;
    const consumer = createRefreshConsumer(() => current.current);
    listeners.add(consumer);
    return () => {
      consumer.clear();
      listeners.delete(consumer);
    };
  }, [listeners]);
}
interface ChromeProps {
  readonly workspaceSlug: string;
  readonly initial: Ready | Unavailable;
  readonly children: React.ReactNode;
}
export function WorkspaceChrome({
  workspaceSlug,
  initial,
  children,
}: ChromeProps) {
  const router = useRouter();
  if (initial.status === "unavailable")
    return (
      <WorkspaceChromeProvider value={{ workspaceSlug, ...initial }}>
        <Alert tone="warning">
          <AlertDescription>
            Workspace navigation is unavailable.
          </AlertDescription>
          <Button onClick={() => router.refresh()}>Reload workspace</Button>
        </Alert>
        {children}
      </WorkspaceChromeProvider>
    );
  return (
    <LiveWorkspace workspaceSlug={workspaceSlug} initial={initial}>
      {children}
    </LiveWorkspace>
  );
}
export function formatDirectMessageLabel(
  dm: WorkspaceShellDirectMessageDto,
  viewerParticipantId: string,
): string {
  const others = dm.participants.filter(
    (member) => member.participantId !== viewerParticipantId,
  );
  if (others.length === 0) {
    return dm.participants.map((member) => member.displayName).join(", ");
  }
  return others.map((member) => member.displayName).join(", ");
}

function LiveWorkspace({
  workspaceSlug,
  initial,
  children,
}: ChromeProps & { readonly initial: Ready }) {
  const pathname = usePathname();
  const router = useRouter();
  const queryClient = useQueryClient();
  const base = "/w/" + workspaceSlug;
  const [listeners] = React.useState(() => new Set<RefreshConsumer>());
  const [quick, setQuick] = React.useState(false);
  const hint = useShortcutHint("mod+k");
  useShortcut("mod+k", () => setQuick((open) => !open));
  const [signingOut, setSigningOut] = React.useState(false);
  const [realtimeStatus, setStatus] =
    React.useState<RealtimeConnectionStatus>("connecting");
  const loop = React.useRef<RealtimeStreamLoopHandle | null>(null);
  const { clearAllPending } = usePendingSend(workspaceSlug);
  const clearPending = React.useRef(clearAllPending);
  clearPending.current = clearAllPending;
  const { data: view } = useQuery({
    queryKey: ["workspace-shell", workspaceSlug, "sidebar"],
    initialData: initial.sidebar,
    enabled: !signingOut && realtimeStatus !== "revoked",
    staleTime: Infinity,
    queryFn: async ({ signal }) => {
      const response = await fetch(
        "/api/workspaces/" + workspaceSlug + "/shell",
        { signal, cache: "no-store" },
      );
      const result = parseWorkspaceShellView(await readJsonSafe(response));
      if (!response.ok || !result) throw new Error("Unable to load navigation");
      return result;
    },
  });
  const refreshSidebar = React.useCallback(
    () =>
      queryClient.invalidateQueries({
        queryKey: ["workspace-shell", workspaceSlug],
      }),
    [queryClient, workspaceSlug],
  );
  React.useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const rootIntents = new Set<RefreshIntent>();
    const stop = () => {
      live = false;
      clearTimeout(timer);
      timer = undefined;
      rootIntents.clear();
      for (const consumer of listeners) consumer.clear();
    };
    const stream = startRealtimeStreamLoop({
      ticketUrl: "/api/workspaces/" + workspaceSlug + "/realtime/ticket",
      onStatusChange: (status) => {
        if (live) setStatus(status);
      },
      onEvent: (event) => {
        if (
          !live ||
          event.type === "ready" ||
          event.type === "shutdown" ||
          event.type === "revoked"
        )
          return;
        for (const intent of planRefresh(event, {})) rootIntents.add(intent);
        for (const consumer of listeners) consumer.onEvent(event);
        if (timer === undefined)
          timer = setTimeout(() => {
            timer = undefined;
            const plan = new Set(rootIntents);
            rootIntents.clear();
            if (plan.has("shell")) void refreshSidebar();
            if (plan.has("router")) router.refresh();
            for (const consumer of listeners) consumer.flush();
          }, 250);
      },
      onRevoked: () => {
        if (live) {
          stop();
          setStatus("revoked");
          void queryClient.cancelQueries({
            queryKey: ["workspace-shell", workspaceSlug],
          });
        }
      },
      onUnauthorized: () => {
        if (live) {
          stop();
          setSigningOut(true);
          clearPending.current();
          queryClient.clear();
          window.location.assign("/login");
        }
      },
    });
    loop.current = stream;
    return () => {
      stop();
      stream.stop();
      loop.current = null;
    };
  }, [workspaceSlug, queryClient, router, refreshSidebar, listeners]);
  const [joinError, setJoinError] = React.useState<string | null>(null);
  const [joiningChannelId, setJoiningChannelId] = React.useState<string | null>(
    null,
  );
  async function handleJoinPublicChannel(
    conversationId: string,
    slug: string,
  ): Promise<void> {
    setJoiningChannelId(conversationId);
    setJoinError(null);
    try {
      const response = await fetch(
        `/api/workspaces/${encodeURIComponent(workspaceSlug)}/channels/join`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json",
          },
          body: JSON.stringify({ conversationId }),
        },
      );
      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        payload = undefined;
      }
      if (!response.ok) {
        setJoinError(readApiError(payload, "Unable to join channel."));
        return;
      }
      await queryClient.invalidateQueries({
        queryKey: ["workspace-shell", workspaceSlug],
      });
      router.push(
        `/w/${encodeURIComponent(workspaceSlug)}/channels/${encodeURIComponent(slug)}`,
      );
    } catch {
      setJoinError("Network error while joining channel.");
    } finally {
      setJoiningChannelId(null);
    }
  }

  async function handleSignOut(): Promise<void> {
    loop.current?.stop();
    setSigningOut(true);
    try {
      await queryClient.cancelQueries();
      await fetch("/api/auth/logout", { method: "POST" });
    } finally {
      clearAllPending();
      queryClient.removeQueries();
      window.location.assign("/login");
    }
  }

  const browseableChannels = view.discoverableChannels.filter(
    (channel) => !channel.isMember,
  );

  if (signingOut) return <main>Signing out…</main>;
  return (
    <WorkspaceChromeProvider
      value={{
        status: "ready",
        workspaceSlug,
        viewer: view.viewer,
        workspace: view.workspace,
        sidebar: view,
        viewerRole: initial.viewerRole,
        realtimeStatus,
        refreshSidebar,
        listeners,
      }}
    >
      <ShellFrame>
        {" "}
        <ShellSidebar>
          <div className="flex items-center justify-between gap-2 border-b border-sidebar-border px-4 py-3.5">
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-sidebar-ink">
                {view.workspace.name}
              </p>
              <p className="truncate font-mono text-xs text-sidebar-muted">
                /{view.workspace.slug}
              </p>
            </div>
            <div className="flex items-center gap-1">
              {view.viewer.canManageWorkspace ? (
                <WorkspaceInvitesDialog view={view} />
              ) : null}

              <WorkspaceSwitcherDialog view={view} />

              <Dialog>
                <DialogTrigger
                  aria-label="Workspace details"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-md text-sidebar-muted hover:bg-sidebar-hover hover:text-sidebar-ink cursor-pointer"
                >
                  <Info className="h-4 w-4" aria-hidden="true" />
                </DialogTrigger>
                <DialogBackdrop />
                <DialogContent>
                  <DialogTitle>{view.workspace.name}</DialogTitle>
                  <DialogDescription>
                    Tenant-isolated Nech workspace routed through the API with
                    PostgreSQL row-level security.
                  </DialogDescription>
                  <dl className="mt-4 space-y-2 rounded-lg border border-edge bg-surface-subtle p-3 text-xs">
                    <div className="flex justify-between gap-2">
                      <dt className="text-ink-muted">Slug</dt>
                      <dd className="font-mono font-medium text-ink">
                        {view.workspace.slug}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-ink-muted">Participant</dt>
                      <dd className="font-medium text-ink">
                        {view.viewer.displayName} ({view.viewer.role})
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-ink-muted">Joined channels</dt>
                      <dd className="font-medium text-ink">
                        {view.channels.length}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-ink-muted">Direct messages</dt>
                      <dd className="font-medium text-ink">
                        {view.directMessages.length}
                      </dd>
                    </div>
                  </dl>
                  <div className="mt-5 flex justify-end">
                    <DialogClose>Close</DialogClose>
                  </div>
                </DialogContent>
              </Dialog>
            </div>
          </div>

          <Button
            variant="sidebar"
            className="mx-3 mt-3 w-auto justify-start border border-sidebar-border bg-sidebar-surface"
            onClick={() => setQuick(true)}
          >
            <Search aria-hidden className="h-4 w-4" />
            Quick switch
            <kbd className="ml-auto text-xs text-sidebar-muted">
              {hint.text}
            </kbd>
          </Button>
          <QuickSwitcher open={quick} onOpenChange={setQuick} view={view} />
          <nav
            aria-label="Workspace navigation"
            className="flex-1 space-y-5 overflow-y-auto px-3 py-4"
          >
            <div>
              <div className="flex items-center justify-between px-2 pb-2">
                <p className="text-xs font-semibold uppercase tracking-wider text-sidebar-muted">
                  Channels
                </p>
                {view.viewer.canCreateChannel ? (
                  <CreateChannelDialog
                    view={view}
                    onCreated={(createdSlug) => {
                      void queryClient.invalidateQueries({
                        queryKey: ["workspace-shell", workspaceSlug],
                      });
                      router.push(
                        `/w/${encodeURIComponent(workspaceSlug)}/channels/${encodeURIComponent(createdSlug)}`,
                      );
                    }}
                  />
                ) : null}
              </div>

              {view.channels.length === 0 ? (
                <p className="px-2 text-xs text-sidebar-muted">
                  No joined channels yet.
                </p>
              ) : (
                <ul className="space-y-1">
                  {view.channels.map((channel) => {
                    const isActive =
                      pathname === base + "/channels/" + channel.slug;
                    return (
                      <li key={channel.conversationId}>
                        <Button
                          variant="sidebar"
                          size="sm"
                          data-active={isActive ? "true" : "false"}
                          aria-current={isActive ? "page" : undefined}
                          render={
                            <Link
                              href={`/w/${encodeURIComponent(workspaceSlug)}/channels/${encodeURIComponent(channel.slug)}`}
                            />
                          }
                          className="justify-between px-2.5"
                        >
                          <span className="flex min-w-0 items-center gap-2">
                            {channel.kind === "private_channel" ? (
                              <Lock
                                className="h-3.5 w-3.5 shrink-0"
                                aria-hidden="true"
                              />
                            ) : (
                              <Hash
                                className="h-3.5 w-3.5 shrink-0"
                                aria-hidden="true"
                              />
                            )}
                            <span className="truncate">{channel.slug}</span>
                          </span>
                          <span className="flex shrink-0 items-center gap-1">
                            {channel.unreadCount > 0 ? (
                              <Badge
                                tone="accent"
                                data-testid="unread-badge"
                                data-conversation-id={channel.conversationId}
                              >
                                {channel.unreadCount}
                                {channel.unreadMentionCount > 0
                                  ? ` (@${channel.unreadMentionCount})`
                                  : ""}
                              </Badge>
                            ) : null}
                            {channel.archivedAt ? (
                              <Badge tone="sidebar">Archived</Badge>
                            ) : null}
                          </span>
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
            {browseableChannels.length > 0 ? (
              <div>
                <p className="px-2 pb-2 text-xs font-semibold uppercase tracking-wider text-sidebar-muted">
                  Browse public channels
                </p>
                {joinError !== null ? (
                  <p className="px-2 pb-2 text-xs text-danger">{joinError}</p>
                ) : null}
                <ul className="space-y-1">
                  {browseableChannels.map((channel) => (
                    <li
                      key={channel.conversationId}
                      className="flex items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-xs text-sidebar-muted"
                    >
                      <span className="flex min-w-0 items-center gap-1.5">
                        <Hash
                          className="h-3.5 w-3.5 shrink-0"
                          aria-hidden="true"
                        />
                        <span className="truncate">{channel.slug}</span>
                      </span>
                      {channel.canJoin ? (
                        <Button
                          type="button"
                          variant="sidebar"
                          size="sm"
                          className="h-6 w-auto px-2 text-xs"
                          disabled={joiningChannelId === channel.conversationId}
                          onClick={() =>
                            void handleJoinPublicChannel(
                              channel.conversationId,
                              channel.slug,
                            )
                          }
                        >
                          {joiningChannelId === channel.conversationId
                            ? "Joining..."
                            : "Join"}
                        </Button>
                      ) : (
                        <Badge tone="sidebar">Blocked</Badge>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            <div>
              <div className="flex items-center justify-between px-2 pb-2">
                <p className="text-xs font-semibold uppercase tracking-wider text-sidebar-muted">
                  Direct messages
                </p>
                {view.viewer.canCreateDm ? (
                  <NewDirectMessageDialog
                    view={view}
                    onOpened={(conversationId) => {
                      void queryClient.invalidateQueries({
                        queryKey: ["workspace-shell", workspaceSlug],
                      });
                      router.push(
                        `/w/${encodeURIComponent(workspaceSlug)}/dm/${encodeURIComponent(conversationId)}`,
                      );
                    }}
                  />
                ) : null}
              </div>

              {view.directMessages.length === 0 ? (
                <p className="px-2 text-xs text-sidebar-muted">
                  No direct messages yet.
                </p>
              ) : (
                <ul className="space-y-1">
                  {view.directMessages.map((dm) => {
                    const isActive =
                      pathname === base + "/dm/" + dm.conversationId;
                    const label = formatDirectMessageLabel(
                      dm,
                      view.viewer.participantId,
                    );
                    return (
                      <li key={dm.conversationId}>
                        <Button
                          variant="sidebar"
                          size="sm"
                          data-active={isActive ? "true" : "false"}
                          aria-current={isActive ? "page" : undefined}
                          render={
                            <Link
                              href={`/w/${encodeURIComponent(workspaceSlug)}/dm/${encodeURIComponent(dm.conversationId)}`}
                            />
                          }
                          className="justify-between px-2.5"
                        >
                          <span className="flex min-w-0 items-center gap-2">
                            {dm.kind === "group_dm" ? (
                              <Users
                                className="h-3.5 w-3.5 shrink-0"
                                aria-hidden="true"
                              />
                            ) : (
                              <MessageCircle
                                className="h-3.5 w-3.5 shrink-0"
                                aria-hidden="true"
                              />
                            )}
                            <span className="truncate">{label}</span>
                          </span>
                          <span className="flex shrink-0 items-center gap-1">
                            {dm.unreadCount > 0 ? (
                              <Badge
                                tone="accent"
                                data-testid="unread-badge"
                                data-conversation-id={dm.conversationId}
                              >
                                {dm.unreadCount}
                                {dm.unreadMentionCount > 0
                                  ? ` (@${dm.unreadMentionCount})`
                                  : ""}
                              </Badge>
                            ) : null}
                          </span>
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
            <div className="border-t border-sidebar-border pt-3">
              {workspaceViews(view).map(({ name, icon: Icon, href }) => (
                <React.Fragment key={href}>
                  {name === "Approvals" ? (
                    <p className="mt-4 px-2 pb-1 text-xs font-semibold uppercase tracking-wider text-sidebar-muted">
                      Governance and access
                    </p>
                  ) : null}
                  {name === "Requests" ? (
                    <p className="mt-4 px-2 pb-1 text-xs font-semibold uppercase tracking-wider text-sidebar-muted">
                      Workflows
                    </p>
                  ) : null}
                  <Button
                    variant="sidebar"
                    size="sm"
                    data-active={pathname === href}
                    aria-current={pathname === href ? "page" : undefined}
                    render={<Link href={href} />}
                    className="justify-start px-2.5"
                  >
                    <Icon className="h-4 w-4" aria-hidden />
                    {name}
                  </Button>
                </React.Fragment>
              ))}
            </div>{" "}
          </nav>

          <div className="border-t border-sidebar-border p-3">
            <div className="flex items-center justify-between gap-2 rounded-lg bg-sidebar-surface px-3 py-2.5">
              <div className="flex min-w-0 items-center gap-2.5">
                <Avatar className="h-8 w-8 border-sidebar-border bg-accent text-accent-ink">
                  <AvatarFallback>
                    {initialsFor(view.viewer.displayName)}
                  </AvatarFallback>
                </Avatar>
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold text-sidebar-ink">
                    {view.viewer.displayName}
                  </p>
                  <p className="truncate text-[11px] text-sidebar-muted">
                    @{view.viewer.handle}
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <Badge
                  tone="sidebar"
                  data-testid="realtime-status"
                  data-realtime-state={realtimeStatus}
                >
                  {realtimeStatus === "connected"
                    ? "Live"
                    : realtimeStatus === "revoked"
                      ? "Revoked"
                      : realtimeStatus === "reconnecting"
                        ? "Reconnecting"
                        : realtimeStatus === "connecting"
                          ? "Connecting"
                          : "Offline"}
                </Badge>
                <Button
                  type="button"
                  variant="sidebar"
                  size="sm"
                  aria-label="Sign out"
                  onClick={() => void handleSignOut()}
                  disabled={signingOut}
                  className="w-auto px-2"
                >
                  <LogOut className="h-4 w-4" aria-hidden="true" />
                  <span className="sr-only">Sign out</span>
                </Button>
              </div>
            </div>
          </div>
        </ShellSidebar>
        <div className="min-w-0">
          {" "}
          {realtimeStatus === "revoked" ? (
            <div className="px-6 pt-4" data-testid="realtime-revoked-alert">
              <Alert tone="danger">
                <AlertTitle>Realtime access revoked</AlertTitle>
                <AlertDescription>
                  Your workspace session no longer has live stream access. Sign
                  in again or contact a workspace owner.
                </AlertDescription>
              </Alert>
            </div>
          ) : null}
          {children}
        </div>
      </ShellFrame>
    </WorkspaceChromeProvider>
  );
}

export function Choice({
  label,
  value,
  options,
  onChange,
  disabled = false,
}: {
  readonly label: string;
  readonly value: string;
  readonly options: readonly (
    string | { readonly id: string; readonly label: string }
  )[];
  readonly onChange: (value: string) => void;
  readonly disabled?: boolean;
}) {
  return (
    <Select
      value={value}
      onValueChange={(item) => {
        if (typeof item === "string") onChange(item);
      }}
    >
      <SelectLabel className="mb-1 block text-sm font-medium">
        {label}
      </SelectLabel>
      <SelectTrigger disabled={disabled} aria-label={label}>
        <SelectValue placeholder={label} />
      </SelectTrigger>
      <SelectContent>
        <SelectList>
          {options.map((item) =>
            typeof item === "string" ? (
              <SelectItem key={item} value={item}>
                {item}
              </SelectItem>
            ) : (
              <SelectItem key={item.id} value={item.id}>
                {item.label}
              </SelectItem>
            ),
          )}
        </SelectList>
      </SelectContent>
    </Select>
  );
}
export function Check({
  label,
  checked,
  onChange,
  disabled = false,
}: {
  readonly label: string;
  readonly checked: boolean;
  readonly onChange: (value: boolean) => void;
  readonly disabled?: boolean;
}) {
  const id = React.useId();
  return (
    <div className="flex items-center gap-2">
      <Checkbox
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={(next) => onChange(next === true)}
      />
      <Label htmlFor={id}>{label}</Label>
    </div>
  );
}
export function MultiChoice({
  label,
  values,
  options,
  onChange,
  limit = 8,
}: {
  readonly label: string;
  readonly values: readonly string[];
  readonly options?: readonly { readonly id: string; readonly label: string }[];
  readonly onChange: (values: readonly string[]) => void;
  readonly limit?: number;
}) {
  const [query, setQuery] = React.useState("");
  const id = React.useId();
  const display = (value: string) =>
    options?.find((o) => o.id === value)?.label ?? value;
  const add = (text: string) => {
    const tag = text.trim().toLowerCase();
    if (
      values.length < limit &&
      /^[a-z0-9](?:[a-z0-9._:-]{0,62}[a-z0-9])?$/.test(tag)
    ) {
      onChange([...new Set([...values, tag])]);
      setQuery("");
    }
  };
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{label}</Label>
      <Combobox<string, true>
        multiple
        maxSelected={limit}
        value={[...values]}
        onValueChange={onChange}
        query={query}
        onQueryChange={setQuery}
        itemToLabel={display}
      >
        <ComboboxChips>
          {values.map((v) => (
            <ComboboxChip key={v} value={v}>
              {display(v)}
              <ComboboxChipRemove aria-label={"Remove " + display(v)}>
                ×
              </ComboboxChipRemove>
            </ComboboxChip>
          ))}
          <ComboboxInput
            id={id}
            aria-label={label}
            placeholder={
              options ? "Find a memory" : "Type a tag and press Enter"
            }
            onKeyDown={(event) => {
              if (!options && ["Enter", ","].includes(event.key)) {
                event.preventDefault();
                add(query);
              }
            }}
          />
        </ComboboxChips>
        <ComboboxContent>
          <ComboboxList aria-label={label}>
            {options ? (
              options.map((o) => (
                <ComboboxItem key={o.id} value={o.id} label={o.label}>
                  {o.label}
                </ComboboxItem>
              ))
            ) : (
              <ComboboxCreate onCreate={add}>Add {query}</ComboboxCreate>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
    </div>
  );
}
export function ConfirmAction({
  label,
  disabled = false,
  onConfirm,
}: {
  readonly label: string;
  readonly disabled?: boolean;
  readonly onConfirm: () => void;
}) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button
        type="button"
        variant="secondary"
        disabled={disabled}
        onClick={() => setOpen(true)}
      >
        {label}
      </Button>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogBackdrop />
        <AlertDialogContent>
          <AlertDialogTitle>{label}?</AlertDialogTitle>
          <AlertDialogDescription>
            This change takes effect immediately.
          </AlertDialogDescription>
          <div className="mt-4 flex gap-2">
            <AlertDialogClose>Go back</AlertDialogClose>
            <Button
              disabled={disabled}
              onClick={() => {
                setOpen(false);
                onConfirm();
              }}
            >
              Confirm {label.toLowerCase()}
            </Button>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
export async function workspaceRead<T>(
  path: string,
  parse: (raw: unknown) => T | undefined,
  signal: AbortSignal,
) {
  try {
    const response = await fetch(path, { signal, cache: "no-store" });
    const raw = await readJsonSafe(response);
    if (response.status === 401) window.location.assign("/login");
    if (!response.ok)
      return {
        ok: false,
        status: response.status,
        message:
          response.status === 404
            ? "This item is no longer available."
            : readApiError(raw, "Unable to load this view."),
      } as const;
    const data = parse(raw);
    if (data === undefined)
      return {
        ok: false,
        status: 503,
        message: "Invalid workspace response.",
      } as const;
    return { ok: true, data } as const;
  } catch {
    return {
      ok: false,
      status: 0,
      message: "Network error while loading workspace data.",
    } as const;
  }
}
export interface WorkspaceReadEntry<T> {
  readonly path: string;
  readonly data: T | null;
  readonly error: string;
  readonly status: number;
}

export interface WorkspaceReadState<T> {
  readonly activePath: string | null;
  readonly result: WorkspaceReadEntry<T> | null;
}

export function syncWorkspaceReadPath<T>(
  state: WorkspaceReadState<T>,
  nextPath: string | null,
): WorkspaceReadState<T> {
  if (state.activePath === nextPath) return state;
  return { activePath: nextPath, result: null };
}

export type WorkspaceReadFetchResult<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly status: number; readonly message: string };

export interface WorkspaceReadController<T> {
  readonly getState: () => WorkspaceReadState<T>;
  readonly setPath: (nextPath: string | null) => WorkspaceReadState<T>;
  readonly load: () => Promise<WorkspaceReadFetchResult<T> | undefined>;
  readonly cancel: () => void;
}

export function createWorkspaceReadController<T>(options: {
  readonly initialPath: string | null;
  readonly read: (
    path: string,
    signal: AbortSignal,
  ) => Promise<WorkspaceReadFetchResult<T>>;
  readonly onChange?: (state: WorkspaceReadState<T>) => void;
}): WorkspaceReadController<T> {
  const guard = createLatestRequestGuard();
  let state: WorkspaceReadState<T> = {
    activePath: options.initialPath,
    result: null,
  };
  return {
    getState: () => state,
    cancel: () => guard.cancel(),
    setPath: (nextPath: string | null) => {
      const next = syncWorkspaceReadPath(state, nextPath);
      if (next === state) return state;
      guard.cancel();
      state = next;
      return state;
    },
    load: async () => {
      const targetPath = state.activePath;
      if (!targetPath) return undefined;
      const ticket = guard.begin();
      const result = await options.read(targetPath, ticket.signal);
      if (!ticket.isLatest() || state.activePath !== targetPath) {
        return undefined;
      }
      state = {
        activePath: targetPath,
        result: result.ok
          ? { path: targetPath, data: result.data, error: "", status: 200 }
          : {
              path: targetPath,
              data: null,
              error: result.message,
              status: result.status,
            },
      };
      options.onChange?.(state);
      return result;
    },
  };
}

export function useWorkspaceRead<T>(
  path: string | null,
  parse: (raw: unknown) => T | undefined,
  initial?: T,
) {
  const hasInitial = initial !== undefined;
  const parseRef = React.useRef(parse);
  parseRef.current = parse;
  const [state, setState] = React.useState<WorkspaceReadState<T>>({
    activePath: path,
    result: null,
  });
  const [controller] = React.useState(() =>
    createWorkspaceReadController<T>({
      initialPath: path,
      read: (targetPath, signal) =>
        workspaceRead(targetPath, parseRef.current, signal),
      onChange: setState,
    }),
  );
  const synced = controller.setPath(path);
  if (synced !== state) {
    setState(synced);
  }
  React.useEffect(() => {
    controller.setPath(path);
    if (!path) {
      controller.cancel();
      return;
    }
    if (!hasInitial) void controller.load();
    return () => controller.cancel();
  }, [controller, path, hasInitial]);
  const current = synced.result?.path === path ? synced.result : null;
  return {
    data: current === null ? (initial ?? null) : current.data,
    error: current?.error ?? "",
    status: current?.status,
    reload: controller.load,
  };
}
interface PageData<T> {
  readonly rows: readonly T[];
  readonly next: string | null;
}
export function useWorkspaceList<T>(
  path: string | null,
  parse: (raw: unknown) => PageData<T> | undefined,
  key: (item: T) => string,
  cursorName = "cursor",
) {
  const [guard] = React.useState(createLatestRequestGuard);
  const [page, setPage] = React.useState<{
    path: string;
    rows: readonly T[];
    cursor: BoundListCursor | null;
  } | null>(null);
  const [error, setError] = React.useState("");
  const [loading, setLoading] = React.useState(false);
  const latest = React.useRef({ path, parse, key, cursorName });
  latest.current = { path, parse, key, cursorName };
  const load = React.useCallback(
    async (cursor: string | null = null) => {
      const targetPath = latest.current.path;
      if (!targetPath) return;
      const ticket = guard.begin();
      setLoading(true);
      setError("");
      const url =
        cursor === null
          ? targetPath
          : targetPath +
            (targetPath.includes("?") ? "&" : "?") +
            latest.current.cursorName +
            "=" +
            encodeURIComponent(cursor);
      const result = await workspaceRead(
        url,
        latest.current.parse,
        ticket.signal,
      );
      if (!ticket.isLatest() || latest.current.path !== targetPath) return;
      setLoading(false);
      if (!result.ok) {
        setError(result.message);
        if (result.status === 404) setPage(null);
        return;
      }
      setPage((previous) => ({
        path: targetPath,
        rows: mergePaginatedItems(
          cursor && previous?.path === targetPath ? previous.rows : [],
          result.data.rows,
          latest.current.key,
        ),
        cursor: bindCursor(targetPath, result.data.next),
      }));
    },
    [guard],
  );
  React.useEffect(() => {
    setPage(null);
    setError("");
    setLoading(false);
    if (!path) {
      guard.cancel();
      return;
    }
    void load();
    return guard.cancel;
  }, [path, cursorName, load, guard]);
  const cursor =
    path && page ? resolveCursorForFilter(page.cursor, path) : null;
  return {
    rows: page?.path === path ? page.rows : [],
    reload: () => load(),
    more: cursor ? () => load(cursor) : null,
    error,
    loading,
  };
}
export type WorkspaceWriteMode = "key" | "plain" | "patch" | "delete";

export interface WorkspaceWriteState {
  readonly begin: (
    path: string,
    body: object,
    mode: WorkspaceWriteMode,
    key?: string,
  ) => PendingSubmissionKey | null;
  readonly finish: (
    mode: WorkspaceWriteMode,
    status: number | null,
    parsedOk: boolean,
  ) => void;
  readonly current: () => PendingSubmissionKey | null;
}

export function createWorkspaceWriteState(): WorkspaceWriteState {
  let pending: PendingSubmissionKey | null = null;
  return {
    begin: (path, body, mode, key) => {
      if (mode !== "key") return null;
      const submission = resolveSubmissionKey(
        pending,
        JSON.stringify({ path, body }),
        () => key ?? crypto.randomUUID(),
      );
      pending = submission;
      return submission;
    },
    finish: (mode, status, parsedOk) => {
      if (mode !== "key") return;
      if (
        parsedOk ||
        (status !== null && !isAmbiguousSubmissionStatus(status))
      ) {
        pending = null;
      }
    },
    current: () => pending,
  };
}

type WorkspaceWriteArgs<T> =
  | [
      body: object,
      parse: (raw: unknown) => T | undefined,
      mode?: Exclude<WorkspaceWriteMode, "delete">,
      key?: string,
    ]
  | [
      query: Readonly<Record<string, string | undefined>>,
      parse: (raw: unknown) => T | undefined,
      mode: "delete",
      key?: never,
    ];

export async function sendWorkspaceWrite<T>(
  tracker: WorkspaceWriteState,
  setError: (message: string) => void,
  path: string,
  ...args: WorkspaceWriteArgs<T>
) {
  const [body, parse, requestedMode, key] = args;
  const mode = requestedMode ?? "key";
  const submission = tracker.begin(path, body, mode, key);
  try {
    let response: Response;
    if (requestedMode === "delete") {
      const query = new URLSearchParams();
      for (const [name, value] of Object.entries(body)) {
        if (value !== undefined) query.set(name, value);
      }
      const search = query.toString();
      response = await fetch(path + (search ? "?" + search : ""), {
        method: "DELETE",
      });
    } else {
      response = await fetch(path, {
        method: mode === "patch" ? "PATCH" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          submission ? { ...body, idempotencyKey: submission.key } : body,
        ),
      });
    }
    const raw = await readJsonSafe(response);
    if (response.status === 401) window.location.assign("/login");
    if (!response.ok) {
      tracker.finish(mode, response.status, false);
      const failure = readApiErrorDto(raw);
      setError(failure?.message ?? "Unable to save changes.");
      return { ok: false, status: response.status, failure } as const;
    }
    const data = parse(raw);
    if (data === undefined) {
      tracker.finish(mode, null, false);
      setError("Invalid workspace receipt.");
      return;
    }
    tracker.finish(mode, response.status, true);
    return { ok: true, data } as const;
  } catch {
    tracker.finish(mode, null, false);
    setError("Network error. Check your connection and try again.");
    return;
  }
}
export function useWorkspaceWrite() {
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const [tracker] = React.useState(createWorkspaceWriteState);
  const saving = React.useRef(false);
  async function send<T>(path: string, ...args: WorkspaceWriteArgs<T>) {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    setError("");
    try {
      return await sendWorkspaceWrite<T>(tracker, setError, path, ...args);
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }
  return { send, busy, error, setError };
}

export function TextField({
  label,
  value,
  onChange,
  multiline = false,
  disabled = false,
}: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly multiline?: boolean;
  readonly disabled?: boolean;
}) {
  const id = React.useId();
  const Control = multiline ? Textarea : Input;
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{label}</Label>
      <Control
        id={id}
        disabled={disabled}
        value={value}
        onChange={(event) => onChange(event.currentTarget.value)}
      />
    </div>
  );
}
export function conversationOptions(view: WorkspaceShellView) {
  return [
    ...view.channels
      .filter((c) => !c.archivedAt)
      .map((c) => ({ id: c.conversationId, label: "#" + c.slug })),
    ...view.directMessages.map((dm) => ({
      id: dm.conversationId,
      label: formatDirectMessageLabel(dm, view.viewer.participantId),
    })),
  ];
}
