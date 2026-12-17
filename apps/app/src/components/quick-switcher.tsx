"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import {
  CreditCard,
  ShieldCheck,
  SlidersHorizontal,
  Mail,
  BookOpen,
  Brain,
  Users,
  UserPlus,
  ClipboardCheck,
  FileArchive,
  Package,
  Plug,
} from "lucide-react";
import {
  Dialog,
  DialogClose,
  DialogBackdrop,
  DialogContent,
  DialogTitle,
  DialogDescription,
  Command,
  CommandInput,
  CommandList,
  CommandItem,
  CommandItemText,
  CommandGroup,
  CommandGroupLabel,
  CommandStatus,
} from "@nech/ui";
import { createLatestRequestGuard } from "../lib/list-sync";
import {
  parseFindAgentsResponse,
  parseMemorySearchResponse,
} from "../lib/m5-client-model";
import { readJsonSafe } from "../lib/shared";
import {
  parseSearchMessagesResponse,
  type WebSearchMessageHit,
  type WorkspaceShellView,
} from "../lib/workspace-shell-model";
import { canOpenContactsView } from "../lib/contacts-model";
import { SearchDialog } from "./search-dialog";
export function workspaceViews(view: WorkspaceShellView) {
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
  ];
  if (canOpenContactsView(view))
    views.push({ name: "Contacts", icon: UserPlus });
  if (view.viewer.canManageWorkspace)
    views.push(
      { name: "Connections", icon: Plug },
      { name: "Activity", icon: ShieldCheck },
    );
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
}
export function QuickSwitcher({ open, onOpenChange, view }: Props) {
  const router = useRouter();
  const [query, setQuery] = React.useState("");
  const [full, setFull] = React.useState<string | null>(null);
  const [remote, setRemote] = React.useState<readonly Group[]>([]);
  const [guard] = React.useState(createLatestRequestGuard);
  const slug = view.workspace.slug;
  const base = "/w/" + slug + "/";
  const change = React.useCallback(
    (value: string) => {
      guard.cancel();
      setRemote([]);
      setQuery(value);
    },
    [guard],
  );
  const close = () => {
    change("");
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
  React.useEffect(() => {
    if (!open) {
      change("");
      return;
    }
    if ([...query.trim()].length < 2) return;
    const ticket = guard.begin();
    const term = encodeURIComponent(query.trim());
    const load = async (
      name: string,
      path: string,
      parse: (raw: unknown) => readonly Option[] | undefined,
    ) => {
      let items: readonly Option[] | undefined;
      try {
        const response = await fetch(
          "/api/workspaces/" + slug + "/" + path + "&limit=5",
          { signal: ticket.signal, cache: "no-store" },
        );
        if (response.ok) items = parse(await readJsonSafe(response));
      } catch {
        if (!ticket.isLatest()) return;
      }
      if (ticket.isLatest())
        setRemote((current) => [
          ...current,
          { name, items: items ?? [], failed: items === undefined },
        ]);
    };
    const timer = setTimeout(() => {
      void load(
        "Agents",
        "participants?kinds=human,agent,service&query=" + term,
        (raw) =>
          parseFindAgentsResponse(raw)?.agents.map((item) => ({
            value: "agent:" + item.participantId,
            href: base + "agents?participantId=" + item.participantId,
            label: item.displayName + " @" + item.handle,
          })),
      );
      void load("Messages", "messages/search?query=" + term, (raw) =>
        parseSearchMessagesResponse(raw)?.hits.map(messageOption),
      );
      void load(
        "Memories",
        "memories/search?statuses=proposed,active,disputed&text=" + term,
        (raw) =>
          parseMemorySearchResponse(raw)?.hits.map(({ record }) => ({
            value: "memory:" + record.id,
            href:
              base + "memory?scope=" + record.scope + "&memoryId=" + record.id,
            label: record.title,
          })),
      );
    }, 200);
    return () => {
      clearTimeout(timer);
      guard.cancel();
    };
  }, [query, open, guard, base, slug, change, messageOption]);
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
    {
      name: "Views",
      items: workspaceViews(view).map((item) => ({
        value: "view:" + item.name,
        label: item.name,
        href: item.href,
      })),
    },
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
        <DialogContent>
          <DialogTitle>Quick switch</DialogTitle>
          <DialogDescription>
            Find a conversation, view, participant, message or memory.
          </DialogDescription>
          <Command filter={false} query={query} onQueryChange={change}>
            <CommandInput
              aria-label="Quick switcher"
              placeholder="Search this workspace"
            />
            <CommandList
              aria-label="Workspace results"
              className="max-h-[60vh] overflow-auto"
            >
              {groups.map((group) =>
                group.failed ? (
                  <CommandStatus key={group.name} className="not-sr-only">
                    {group.name} unavailable
                  </CommandStatus>
                ) : group.items.length ? (
                  <CommandGroup key={group.name}>
                    <CommandGroupLabel>{group.name}</CommandGroupLabel>
                    {group.items.map((item) => (
                      <CommandItem
                        key={item.value}
                        value={item.value}
                        label={item.label}
                        data-key={item.value}
                        onSelect={() => {
                          close();
                          router.push(item.href);
                        }}
                      >
                        <CommandItemText>{item.label}</CommandItemText>
                      </CommandItem>
                    ))}
                  </CommandGroup>
                ) : null,
              )}
              {query.trim() ? (
                <CommandItem
                  value={"search:" + query}
                  onSelect={() => {
                    setFull(query);
                    close();
                  }}
                >
                  Search messages for “{query}”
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
