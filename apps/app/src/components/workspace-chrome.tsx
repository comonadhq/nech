"use client";

import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  ShellFrame,
  useShortcut,
} from "@nech/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import * as React from "react";
import { parseFindAgentsResponse } from "../lib/m5-client-model";
import {
  OVERSIGHT_SIDEBAR_DM_LIMIT,
  parseOversightListConversationsResponse,
  selectSidebarAgentDms,
  type OversightConversationSummary,
} from "../lib/oversight-model";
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
import { readJsonSafe } from "../lib/shared";
import type { WorkspaceChromeOutcome } from "../lib/workspace-shell";
import {
  parseWorkspaceShellView,
  type WorkspaceShellView,
} from "../lib/workspace-shell-model";
import { WorkspaceSidebar } from "./chrome/workspace-sidebar";
import { usePendingSend } from "./providers";

export {
  Check,
  Choice,
  ConfirmAction,
  MultiChoice,
  TextField,
} from "./chrome/workspace-controls";
export {
  conversationOptions,
  createWorkspaceReadController,
  createWorkspaceWriteState,
  formatDirectMessageLabel,
  sendWorkspaceWrite,
  syncWorkspaceReadPath,
  useWorkspaceList,
  useWorkspaceRead,
  useWorkspaceWrite,
  workspaceRead,
  type WorkspaceReadController,
  type WorkspaceReadEntry,
  type WorkspaceReadFetchResult,
  type WorkspaceReadState,
  type WorkspaceWriteMode,
  type WorkspaceWriteState,
} from "./chrome/workspace-data-hooks";

export interface InitialOversightSidebarData {
  readonly hasOwnedAgents: boolean;
  readonly conversations: readonly OversightConversationSummary[];
}

type Unavailable = {
  readonly status: "unavailable";
  readonly outcome: Exclude<WorkspaceChromeOutcome, { kind: "ok" }>;
};

interface Ready {
  readonly status: "ready";
  readonly sidebar: WorkspaceShellView;
  readonly viewerRole: "owner" | "admin" | "member";
  readonly initialOversight?: InitialOversightSidebarData | undefined;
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

function LiveWorkspace({
  workspaceSlug,
  initial,
  children,
}: ChromeProps & { readonly initial: Ready }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [listeners] = React.useState(() => new Set<RefreshConsumer>());
  const [quick, setQuick] = React.useState(false);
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
        "/api/workspaces/" + encodeURIComponent(workspaceSlug) + "/shell",
        { signal, cache: "no-store" },
      );
      const result = parseWorkspaceShellView(await readJsonSafe(response));
      if (!response.ok || !result) throw new Error("Unable to load navigation");
      return result;
    },
  });

  const viewerParticipantId = view.viewer.participantId;
  const oversightSidebarQuery = useQuery<InitialOversightSidebarData>({
    queryKey: ["oversight", workspaceSlug, "sidebar"],
    ...(initial.initialOversight !== undefined
      ? { initialData: initial.initialOversight }
      : {}),
    enabled: !signingOut && realtimeStatus !== "revoked",
    staleTime: Infinity,
    queryFn: async ({ signal }) => {
      const encoded = encodeURIComponent(workspaceSlug);
      const [agentsRes, convsRes] = await Promise.all([
        fetch(
          `/api/workspaces/${encoded}/participants?kinds=agent,service&limit=50`,
          { signal, cache: "no-store" },
        ),
        fetch(
          `/api/workspaces/${encoded}/oversight/conversations?includeMemberConversations=false&limit=50`,
          { signal, cache: "no-store" },
        ),
      ]);
      if (!agentsRes.ok || !convsRes.ok) {
        throw new Error("Unable to refresh oversight sidebar");
      }
      const agentsParsed = parseFindAgentsResponse(
        await readJsonSafe(agentsRes),
      );
      const convsParsed = parseOversightListConversationsResponse(
        await readJsonSafe(convsRes),
      );
      if (agentsParsed === undefined || convsParsed === undefined) {
        throw new Error("Invalid oversight sidebar payload");
      }
      const hasOwnedAgents = agentsParsed.agents.some(
        (agent) =>
          agent.active && agent.ownerParticipantId === viewerParticipantId,
      );
      const conversations = convsParsed.conversations;
      return {
        hasOwnedAgents: hasOwnedAgents || conversations.length > 0,
        conversations,
      };
    },
  });

  const agentDms = React.useMemo(
    () =>
      selectSidebarAgentDms(
        oversightSidebarQuery.data?.conversations ?? [],
        OVERSIGHT_SIDEBAR_DM_LIMIT,
      ),
    [oversightSidebarQuery.data?.conversations],
  );
  const hasOwnedAgents = oversightSidebarQuery.data?.hasOwnedAgents ?? false;

  const refreshSidebar = React.useCallback(async () => {
    await Promise.all([
      queryClient.invalidateQueries({
        queryKey: ["workspace-shell", workspaceSlug],
      }),
      queryClient.invalidateQueries({
        queryKey: ["oversight", workspaceSlug, "sidebar"],
      }),
    ]);
  }, [queryClient, workspaceSlug]);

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
      ticketUrl:
        "/api/workspaces/" +
        encodeURIComponent(workspaceSlug) +
        "/realtime/ticket",
      includeOversight: true,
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
        for (const intent of planRefresh(event, { oversight: true })) {
          rootIntents.add(intent);
        }
        for (const consumer of listeners) consumer.onEvent(event);
        if (timer === undefined)
          timer = setTimeout(() => {
            timer = undefined;
            const plan = new Set(rootIntents);
            rootIntents.clear();
            if (plan.has("shell")) void refreshSidebar();
            if (plan.has("oversight")) {
              if (!plan.has("shell")) {
                void queryClient.invalidateQueries({
                  queryKey: ["oversight", workspaceSlug, "sidebar"],
                });
              }
              void queryClient.invalidateQueries({
                queryKey: ["oversight", workspaceSlug, "list"],
              });
            }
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
          void queryClient.cancelQueries({
            queryKey: ["oversight", workspaceSlug],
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
        initialOversight: oversightSidebarQuery.data,
        realtimeStatus,
        refreshSidebar,
        listeners,
      }}
    >
      <ShellFrame>
        <WorkspaceSidebar
          workspaceSlug={workspaceSlug}
          view={view}
          hasOwnedAgents={hasOwnedAgents}
          agentDms={agentDms}
          realtimeStatus={realtimeStatus}
          signingOut={signingOut}
          quickOpen={quick}
          onQuickOpenChange={setQuick}
          onSignOut={handleSignOut}
        />
        <div className="min-w-0">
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
