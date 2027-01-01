"use client";

import { Alert, AlertDescription, Button } from "@nech/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import * as React from "react";
import {
  EXPECTED_WORKSPACE_ID_HEADER,
  writeBrowserActiveWorkspaceCookie,
} from "../lib/active-workspace";
import {
  OVERSIGHT_SIDEBAR_DM_LIMIT,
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
  type RefreshConsumerTarget,
  type RefreshContext,
  type RefreshIntent,
} from "../lib/realtime-refresh";
import { readJsonSafe } from "../lib/shared";
import {
  bindActiveTabWorkspace,
  fetchWorkspaceApi,
} from "../lib/workspace-fetch";
import type { WorkspaceChromeOutcome } from "../lib/workspace-shell";
import {
  parseWorkspaceShellView,
  type WorkspaceShellView,
} from "../lib/workspace-shell-model";
import { WorkspaceChromeShell } from "./chrome/mobile-shell-bar";
import { fetchOversightSidebarData } from "./chrome/workspace-data-hooks";
import { NeedsYouProvider } from "./home/needs-you";
import { PageRefreshProvider, usePageRefresh } from "./chrome/page-refresh";
import { useSignOutQuestion } from "./chrome/sign-out-question";
import { useListedChats } from "./chrome/use-listed-chats";
import { useSession } from "./chrome/use-session";
import { WorkspaceIdentityProvider } from "./providers";

export {
  Check,
  Choice,
  ConfirmAction,
  TextField,
} from "./chrome/workspace-controls";
export {
  conversationOptions,
  createWorkspaceReadController,
  createWorkspaceWriteState,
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
      readonly retryOversight?: (() => Promise<unknown>) | undefined;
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
  handler: RefreshConsumerTarget["handler"],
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
    <PageRefreshProvider>
      <LiveWorkspace workspaceSlug={workspaceSlug} initial={initial}>
        {children}
      </LiveWorkspace>
    </PageRefreshProvider>
  );
}

function LiveWorkspace({
  workspaceSlug,
  initial,
  children,
}: ChromeProps & { readonly initial: Ready }) {
  const refreshPage = usePageRefresh();
  const queryClient = useQueryClient();
  const workspaceId = initial.sidebar.workspace.id;
  const [listeners] = React.useState(() => new Set<RefreshConsumer>());
  const [connection, setStatus] = React.useState<
    RealtimeConnectionStatus | "moved"
  >("connecting");
  const paused = connection === "moved" || connection === "revoked";
  const realtimeStatus = connection === "moved" ? "disconnected" : connection;
  const loop = React.useRef<RealtimeStreamLoopHandle | null>(null);
  const { session, streamTurn, end, signOut: endSession } = useSession(loop);
  const signingOut = session !== "open";

  React.useEffect(() => {
    writeBrowserActiveWorkspaceCookie({ workspaceId });
    if (initial.sidebar.workspace.slug !== workspaceSlug) setStatus("moved");
  }, [workspaceId, workspaceSlug, initial.sidebar.workspace.slug]);

  const { data: view, refetch: checkAddress } = useQuery({
    queryKey: ["workspace-shell", workspaceId, "sidebar"],
    initialData: initial.sidebar,
    enabled: !signingOut && realtimeStatus !== "revoked",
    staleTime: Infinity,
    queryFn: async ({ signal }) => {
      const response = await fetchWorkspaceApi(
        "/api/workspaces/" + encodeURIComponent(workspaceSlug) + "/shell",
        {
          signal,
          cache: "no-store",
          headers: { [EXPECTED_WORKSPACE_ID_HEADER]: workspaceId },
        },
      );
      const result = parseWorkspaceShellView(await readJsonSafe(response));
      if (!response.ok || !result) throw new Error("Unable to load navigation");
      return result;
    },
  });

  useListedChats(workspaceId, view);
  const viewerParticipantId = view.viewer.participantId;
  const oversightSidebarQuery = useQuery<InitialOversightSidebarData>({
    queryKey: ["oversight", workspaceId, "sidebar"],
    ...(initial.initialOversight !== undefined
      ? { initialData: initial.initialOversight }
      : {}),
    enabled: !signingOut && realtimeStatus !== "revoked",
    staleTime: Infinity,
    queryFn: ({ signal }) =>
      fetchOversightSidebarData({
        workspaceSlug,
        workspaceId,
        viewerParticipantId,
        signal,
      }),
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
        queryKey: ["workspace-shell", workspaceId],
      }),
      queryClient.invalidateQueries({
        queryKey: ["oversight", workspaceId, "sidebar"],
      }),
    ]);
  }, [queryClient, workspaceId]);

  React.useEffect(() => {
    if (paused) return bindActiveTabWorkspace(workspaceId, workspaceSlug);
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const rootIntents = new Set<RefreshIntent>();
    const stop = () => {
      live = false;
      clearTimeout(timer);
      rootIntents.clear();
      for (const consumer of listeners) consumer.clear();
    };
    const queryKey = ["workspace-shell", workspaceId];
    const unbind = bindActiveTabWorkspace(workspaceId, workspaceSlug, () => {
      if (!live) return;
      stop();
      void queryClient.cancelQueries({ queryKey });
      setStatus("moved");
    });
    const stream = startRealtimeStreamLoop({
      ticketUrl: `/api/workspaces/${encodeURIComponent(workspaceSlug)}/realtime/ticket`,
      expectedWorkspaceId: workspaceId,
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
          timer = setTimeout(async () => {
            timer = undefined;
            const plan = new Set(rootIntents);
            rootIntents.clear();
            const shell = plan.has("shell");
            if (shell) void refreshSidebar();
            if (plan.has("oversight")) {
              if (!shell) {
                void queryClient.invalidateQueries({
                  queryKey: ["oversight", workspaceId, "sidebar"],
                });
              }
              void queryClient.invalidateQueries({
                queryKey: ["oversight", workspaceId, "list"],
              });
            }
            for (const consumer of listeners)
              if (consumer.flush() === "router") plan.add("router");
            if (plan.has("router")) {
              const address = await checkAddress({ cancelRefetch: !shell });
              if (live && address.isSuccess) refreshPage();
            }
          }, 250);
      },
      onRevoked: () => {
        if (live) {
          stop();
          setStatus("revoked");
          void queryClient.cancelQueries({ queryKey });
          void queryClient.cancelQueries({
            queryKey: ["oversight", workspaceId],
          });
          void queryClient.cancelQueries({
            queryKey: ["agent-reports", workspaceId],
          });
        }
      },
      onUnauthorized: () => {
        if (live) {
          stop();
          end();
        }
      },
    });
    loop.current = stream;
    return () => {
      unbind();
      stop();
      stream.stop();
      loop.current = null;
    };
  }, [
    workspaceId,
    workspaceSlug,
    queryClient,
    checkAddress,
    refreshPage,
    refreshSidebar,
    listeners,
    streamTurn,
    paused,
    end,
  ]);

  const signOut = useSignOutQuestion(endSession, view.memberships);

  if (session === "ended") return <main>Signing out…</main>;
  return (
    <WorkspaceIdentityProvider value={workspaceId}>
      <WorkspaceChromeProvider
        value={{
          status: "ready",
          workspaceSlug,
          viewer: view.viewer,
          workspace: view.workspace,
          sidebar: view,
          viewerRole: initial.viewerRole,
          initialOversight: oversightSidebarQuery.data,
          retryOversight:
            oversightSidebarQuery.data === undefined &&
            oversightSidebarQuery.errorUpdateCount > 0
              ? () => oversightSidebarQuery.refetch()
              : undefined,
          realtimeStatus,
          refreshSidebar,
          listeners,
        }}
      >
        <NeedsYouProvider workspaceSlug={workspaceSlug}>
          <WorkspaceChromeShell
            moved={connection === "moved"}
            onAddressChecked={setStatus}
            workspaceSlug={workspaceSlug}
            view={view}
            hasOwnedAgents={hasOwnedAgents}
            agentDms={agentDms}
            realtimeStatus={realtimeStatus}
            signingOut={signingOut}
            onSignOut={signOut.ask}
          >
            {children}
          </WorkspaceChromeShell>
          {signOut.question}
        </NeedsYouProvider>
      </WorkspaceChromeProvider>
    </WorkspaceIdentityProvider>
  );
}
