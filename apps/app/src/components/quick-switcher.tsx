"use client";

import {
  Command,
  CommandGroup,
  CommandGroupLabel,
  CommandInput,
  CommandItem,
  CommandItemText,
  CommandList,
  CommandStatus,
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@nech/ui";
import { useQueries } from "@tanstack/react-query";
import {
  BookOpen,
  Brain,
  ClipboardCheck,
  CreditCard,
  Eye,
  FileArchive,
  Mail,
  Package,
  Plug,
  ShieldCheck,
  SlidersHorizontal,
  UserPlus,
  Users,
} from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { EXPECTED_WORKSPACE_ID_HEADER } from "../lib/active-workspace";
import { canOpenContactsView } from "../lib/contacts-model";
import {
  parseFindAgentsResponse,
  parseMemorySearchResponse,
} from "../lib/m5-client-model";
import {
  formatOversightConversationLabel,
  type OversightConversationSummary,
} from "../lib/oversight-model";
import { readJsonSafe } from "../lib/shared";
import {
  parseSearchMessagesResponse,
  type WebSearchMessageHit,
  type WorkspaceShellView,
} from "../lib/workspace-shell-model";
import { SearchDialog } from "./search-dialog";

export interface WorkspaceViewsOptions {
  readonly hasOwnedAgents?: boolean | undefined;
}

export function workspaceViews(
  view: WorkspaceShellView,
  options: WorkspaceViewsOptions = {},
) {
  const views = [
    { name: "Approvals", icon: ShieldCheck },
    { name: "Governance", icon: SlidersHorizontal },
    { name: "Adapters", icon: Mail },
    { name: "Agents", icon: Users },
    { name: "Knowledge", icon: BookOpen },
    { name: "Memory", icon: Brain },
    { name: "Requests", icon: ClipboardCheck },
    { name: "Artefacts", icon: FileArchive },
    { name: "Handoffs", icon: Package },
    { name: "Billing", icon: CreditCard },
    { name: "Connections", icon: Plug },
  ];
  if (options.hasOwnedAgents) {
    views.splice(3, 0, { name: "Communications", icon: Eye });
  }
  if (canOpenContactsView(view))
    views.push({ name: "Contacts", icon: UserPlus });
  if (view.viewer.canManageWorkspace)
    views.push({ name: "Activity", icon: ShieldCheck });
  return views.map((item) => ({
    ...item,
    href: "/w/" + view.workspace.slug + "/" + item.name.toLowerCase(),
  }));
}

interface Option {
  readonly value: string;
  readonly label: string;
  readonly href: string;
}

interface Group {
  readonly name: string;
  readonly items: readonly Option[];
  readonly failed?: boolean;
}

interface Props {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly view: WorkspaceShellView;
  readonly hasOwnedAgents?: boolean | undefined;
  readonly agentDms?: readonly OversightConversationSummary[] | undefined;
}

export function QuickSwitcher({
  open,
  onOpenChange,
  view,
  hasOwnedAgents = false,
  agentDms = [],
}: Props) {
  const router = useRouter();
  const [query, setQuery] = React.useState("");
  const [debouncedQuery, setDebouncedQuery] = React.useState("");
  const [full, setFull] = React.useState<string | null>(null);
  const slug = view.workspace.slug;
  const workspaceId = view.workspace.id;
  const base = "/w/" + slug + "/";

  const change = React.useCallback((value: string) => {
    setQuery(value);
    if ([...value.trim()].length < 2) {
      setDebouncedQuery("");
    }
  }, []);

  React.useEffect(() => {
    if (!open) {
      setQuery("");
      setDebouncedQuery("");
      return;
    }
    const trimmed = query.trim();
    if ([...trimmed].length < 2) {
      setDebouncedQuery("");
      return;
    }
    const timer = setTimeout(() => setDebouncedQuery(trimmed), 200);
    return () => clearTimeout(timer);
  }, [open, query]);

  const close = () => {
    setQuery("");
    setDebouncedQuery("");
    onOpenChange(false);
  };

  const messageOption = React.useCallback(
    (hit: WebSearchMessageHit) => {
      const root = hit.threadRootMessageId ?? hit.messageId;
      return {
        value: ["message", hit.conversationId, root, hit.messageId].join(":"),
        href:
          base +
          (hit.channelSlug
            ? "channels/" + hit.channelSlug
            : "dm/" + hit.conversationId) +
          "?thread=" +
          root +
          "&message=" +
          hit.messageId,
        label: hit.senderDisplayName + " · " + hit.snippet,
      };
    },
    [base],
  );

  const remoteEnabled = open && [...debouncedQuery].length >= 2;
  const encodedTerm = encodeURIComponent(debouncedQuery);
  const encodedSlug = encodeURIComponent(slug);

  const remoteQueries = useQueries({
    queries: [
      {
        queryKey: ["quick-switcher", workspaceId, "agents", debouncedQuery],
        enabled: remoteEnabled,
        retry: false,
        queryFn: async ({ signal }): Promise<readonly Option[]> => {
          const response = await fetch(
            `/api/workspaces/${encodedSlug}/participants?kinds=human,agent,service&query=${encodedTerm}&limit=5`,
            {
              signal,
              cache: "no-store",
              headers: { [EXPECTED_WORKSPACE_ID_HEADER]: workspaceId },
            },
          );
          if (!response.ok) throw new Error("Agents unavailable");
          const parsed = parseFindAgentsResponse(await readJsonSafe(response));
          if (parsed === undefined) throw new Error("Invalid agents response");
          return parsed.agents.map((item) => ({
            value: "agent:" + item.participantId,
            href: base + "agents?participantId=" + item.participantId,
            label: item.displayName + " @" + item.handle,
          }));
        },
      },
      {
        queryKey: ["quick-switcher", workspaceId, "messages", debouncedQuery],
        enabled: remoteEnabled,
        retry: false,
        queryFn: async ({ signal }): Promise<readonly Option[]> => {
          const response = await fetch(
            `/api/workspaces/${encodedSlug}/messages/search?query=${encodedTerm}&limit=5`,
            {
              signal,
              cache: "no-store",
              headers: { [EXPECTED_WORKSPACE_ID_HEADER]: workspaceId },
            },
          );
          if (!response.ok) throw new Error("Messages unavailable");
          const parsed = parseSearchMessagesResponse(
            await readJsonSafe(response),
          );
          if (parsed === undefined) {
            throw new Error("Invalid messages response");
          }
          return parsed.hits.map(messageOption);
        },
      },
      {
        queryKey: ["quick-switcher", workspaceId, "memories", debouncedQuery],
        enabled: remoteEnabled,
        retry: false,
        queryFn: async ({ signal }): Promise<readonly Option[]> => {
          const response = await fetch(
            `/api/workspaces/${encodedSlug}/memories/search?statuses=proposed,active,disputed&text=${encodedTerm}&limit=5`,
            {
              signal,
              cache: "no-store",
              headers: { [EXPECTED_WORKSPACE_ID_HEADER]: workspaceId },
            },
          );
          if (!response.ok) throw new Error("Memories unavailable");
          const parsed = parseMemorySearchResponse(
            await readJsonSafe(response),
          );
          if (parsed === undefined) {
            throw new Error("Invalid memories response");
          }
          return parsed.hits.map(({ record }) => ({
            value: "memory:" + record.id,
            href:
              base + "memory?scope=" + record.scope + "&memoryId=" + record.id,
            label: record.title,
          }));
        },
      },
    ],
  });

  const remoteGroupNames = ["Agents", "Messages", "Memories"] as const;
  const showRemote = remoteEnabled && debouncedQuery === query.trim();
  const remote: Group[] = showRemote
    ? remoteQueries.flatMap((result, index): Group[] => {
        const name = remoteGroupNames[index];
        if (name === undefined) return [];
        if (result.isError) return [{ name, items: [], failed: true }];
        if (result.data === undefined) return [];
        return [{ name, items: result.data, failed: false }];
      })
    : [];

  const unread = (count: number) => (count ? " (" + count + " unread)" : "");
  const local: Group[] = [
    {
      name: "Channels",
      items: view.channels.map((ch) => ({
        value: "channel:" + ch.conversationId,
        label: "#" + ch.slug + unread(ch.unreadCount),
        href: base + "channels/" + ch.slug,
      })),
    },
    {
      name: "Direct messages",
      items: view.directMessages.map((dm) => ({
        value: "dm:" + dm.conversationId,
        label:
          dm.participants
            .filter((p) => p.participantId !== view.viewer.participantId)
            .map((p) => p.displayName)
            .join(", ") + unread(dm.unreadCount),
        href: base + "dm/" + dm.conversationId,
      })),
    },
    ...(agentDms.length > 0
      ? [
          {
            name: "Agent DMs",
            items: agentDms.map((dm) => ({
              value: "agent-dm:" + dm.conversationId,
              label: formatOversightConversationLabel(dm),
              href: base + "communications/" + dm.conversationId,
            })),
          },
        ]
      : []),
    {
      name: "Views",
      items: workspaceViews(view, { hasOwnedAgents }).map((item) => ({
        value: "view:" + item.name,
        label: item.name,
        href: item.href,
      })),
    },
    ...(view.memberships.length > 0
      ? [
          {
            name: "Workspaces",
            items: view.memberships.map((ws) => ({
              value: "workspace:" + ws.workspaceId,
              label:
                ws.workspaceName +
                " (/w/" +
                ws.workspaceSlug +
                ")" +
                (ws.workspaceId === view.workspace.id ? " · Current" : ""),
              href: "/w/" + encodeURIComponent(ws.workspaceSlug),
            })),
          },
        ]
      : []),
  ];
  const groups = [
    ...local.map((group) => ({
      ...group,
      items: group.items.filter((item) =>
        item.label.toLowerCase().includes(query.trim().toLowerCase()),
      ),
    })),
    ...remote,
  ];
  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(value) => {
          if (!value) close();
        }}
      >
        <DialogBackdrop />
        <DialogContent className="overflow-x-hidden">
          <DialogTitle>Quick switch</DialogTitle>
          <DialogDescription>
            Find a conversation, view, participant, message or memory.
          </DialogDescription>
          <Command
            className="min-w-0"
            filter={false}
            query={query}
            onQueryChange={change}
          >
            <CommandInput
              aria-label="Quick switcher"
              placeholder="Search this workspace"
            />
            <CommandList
              aria-label="Workspace results"
              className="max-h-[60vh] overflow-x-hidden overflow-y-auto"
            >
              {groups.map((group) =>
                group.failed ? (
                  <CommandStatus key={group.name} className="not-sr-only">
                    {group.name} unavailable
                  </CommandStatus>
                ) : group.items.length ? (
                  <CommandGroup key={group.name} className="min-w-0">
                    <CommandGroupLabel>{group.name}</CommandGroupLabel>
                    {group.items.map((item) => (
                      <CommandItem
                        key={item.value}
                        value={item.value}
                        label={item.label}
                        data-key={item.value}
                        className="min-w-0 overflow-hidden"
                        onSelect={() => {
                          close();
                          router.push(item.href);
                        }}
                      >
                        <CommandItemText className="block min-w-0 flex-1 truncate">
                          {item.label}
                        </CommandItemText>
                      </CommandItem>
                    ))}
                  </CommandGroup>
                ) : null,
              )}
              {query.trim() ? (
                <CommandItem
                  value={"search:" + query}
                  className="min-w-0 overflow-hidden"
                  onSelect={() => {
                    setFull(query);
                    close();
                  }}
                >
                  <span className="min-w-0 flex-1 truncate">
                    Search messages for “{query}”
                  </span>
                </CommandItem>
              ) : null}
            </CommandList>
          </Command>
          <DialogClose>Close</DialogClose>
        </DialogContent>
      </Dialog>
      {full !== null ? (
        <SearchDialog
          initialQuery={full}
          onClose={() => setFull(null)}
          workspaceSlug={slug}
          activeConversationId={null}
          activeConversationLabel=""
          onSelectHit={(hit) => router.push(messageOption(hit).href)}
        />
      ) : null}
    </>
  );
}
