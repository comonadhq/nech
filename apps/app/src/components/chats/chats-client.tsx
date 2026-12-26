"use client";

import {
  CompactButton,
  ListLine,
  ListPage,
  Menu,
  MenuContent,
  MenuItem,
  MenuTrigger,
  NoticeLine,
  PageFact,
} from "@nech/ui";
import { useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";
import {
  countForYou,
  growOrder,
  keepOrder,
  listChannelRows,
  listDirectRows,
  listTalkRows,
  selectTalks,
} from "../../lib/chats-model";
import type { AiSetupLinks } from "../../lib/env";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { AiSetupDialog } from "../ai-setup/ai-setup-dialog";
import { FramePageBar, useFrameNavigation } from "../chrome/frame-page-bar";
import { useJoinChannel } from "../chrome/use-join-channel";
import { useFocusOfLeavingControl } from "../list-page/use-list-focus";
import { useMayUseKeys } from "../list-page/use-may-use-keys";
import { useRowKeys } from "../list-page/use-row-keys";
import { useWorkspaceChrome } from "../workspace-chrome";
import {
  OpenCreateChannelDialog,
  OpenNewDirectMessageDialog,
} from "../workspace-dialogs";
import { ChatGroup, EmptyGroup, JoinGroup } from "./chats-rows";
import { useChatsPlace } from "./use-chats-place";

type OpenDialog = "channel" | "direct" | "ai";

export interface ChatsClientProps {
  readonly view: WorkspaceShellView;
  readonly aiSetupLinks: AiSetupLinks;
}

export function ChatsClient({
  view: firstView,
  aiSetupLinks,
}: ChatsClientProps): React.JSX.Element {
  const chrome = useWorkspaceChrome();
  const view = chrome.status === "ready" ? chrome.sidebar : firstView;
  const oversight =
    chrome.status === "ready" ? chrome.initialOversight : undefined;
  const { slug } = view.workspace;
  const base = `/w/${slug}`;
  const router = useRouter();
  const queryClient = useQueryClient();
  const [dialog, setDialog] = React.useState<OpenDialog | null>(null);
  const [isJoinOpen, setIsJoinOpen] = React.useState(false);
  const plusRef = React.useRef<HTMLButtonElement>(null);
  const openerRef = React.useRef<HTMLElement | null>(null);
  const listRef = React.useRef<HTMLDivElement>(null);
  const titleRef = React.useRef<HTMLHeadingElement>(null);
  useFocusOfLeavingControl({
    listRef,
    headingRef: titleRef,
    summaryRef: titleRef,
  });
  const join = useJoinChannel(view);
  useRowKeys(listRef, null, useMayUseKeys());

  const steps = useFrameNavigation()?.chatSteps ?? null;
  const [order, setOrder] = React.useState(
    () => steps?.readPlace()?.order ?? [],
  );
  const latest = {
    channels: listChannelRows(view),
    direct: listDirectRows(view),
    talks: listTalkRows(
      view,
      selectTalks(order, oversight?.conversations ?? []),
    ),
  };
  const grown = growOrder(order, [
    ...latest.channels,
    ...latest.direct,
    ...latest.talks,
  ]);
  if (grown !== order) setOrder(grown);
  useChatsPlace(listRef, grown, steps);
  const channels = keepOrder(grown, latest.channels);
  const direct = keepOrder(grown, latest.direct);
  const talks = keepOrder(grown, latest.talks);
  const joinable = view.discoverableChannels.filter(
    ({ isMember }) => !isMember,
  );
  const numbers = countForYou(view);
  const forYou = numbers.mentions + numbers.directMessages;
  const mayAddAi = view.viewer.role !== "contact";
  const hasNoAi = oversight?.hasOwnedAgents === false;

  function openFrom(next: OpenDialog, opener: HTMLElement | null): void {
    openerRef.current = opener;
    setDialog(next);
  }

  function goToNewChat(path: string): void {
    void queryClient.invalidateQueries({
      queryKey: ["workspace-shell", view.workspace.id],
    });
    router.push(`${base}/${path}`);
  }

  const dialogOf = (name: OpenDialog) => ({
    open: dialog === name,
    onOpenChange: (isOpen: boolean) => setDialog(isOpen ? name : null),
    findFocus: () => openerRef.current,
  });
  const { canCreateChannel, canCreateDm } = view.viewer;

  return (
    <>
      <ListPage
        bar={
          <FramePageBar
            title="Chats"
            titleRef={titleRef}
            wayOut="tabs"
            hasSearch
            facts={
              forYou === 0 ? null : <PageFact value={forYou} label="for you" />
            }
            actions={
              canCreateChannel || canCreateDm ? (
                <Menu>
                  <MenuTrigger
                    render={
                      <CompactButton
                        ref={plusRef}
                        variant="ghost"
                        size="bar-icon"
                        aria-label="New chat"
                      >
                        <Plus aria-hidden="true" className="h-5 w-5" />
                      </CompactButton>
                    }
                  />
                  <MenuContent>
                    {canCreateDm ? (
                      <MenuItem
                        onSelect={() => openFrom("direct", plusRef.current)}
                      >
                        New direct message
                      </MenuItem>
                    ) : null}
                    {canCreateChannel ? (
                      <MenuItem
                        onSelect={() => openFrom("channel", plusRef.current)}
                      >
                        Create channel
                      </MenuItem>
                    ) : null}
                  </MenuContent>
                </Menu>
              ) : null
            }
          />
        }
        notice={<NoticeLine text={join.error ?? ""} />}
      >
        <div ref={listRef}>
          <ChatGroup
            title="Channels"
            fact={channels.length === 0 ? null : channels.length}
            rows={channels}
            after={
              channels.length === 0 ? (
                <EmptyGroup>
                  You are in no channel yet. A channel is a chat for a team or a
                  topic.
                </EmptyGroup>
              ) : null
            }
          />
          {joinable.length === 0 ? null : (
            <JoinGroup
              channels={joinable}
              isOpen={isJoinOpen}
              onOpenChange={setIsJoinOpen}
              join={join}
            />
          )}
          <ChatGroup
            title="Direct messages"
            fact={direct.length === 0 ? null : direct.length}
            rows={direct}
            after={
              direct.length === 0 ? (
                <EmptyGroup
                  action={
                    canCreateDm ? (
                      <CompactButton
                        variant="secondary"
                        onClick={({ currentTarget }) =>
                          openFrom("direct", currentTarget)
                        }
                      >
                        <Plus aria-hidden="true" className="h-4 w-4" />
                        New direct message
                      </CompactButton>
                    ) : null
                  }
                >
                  A chat with one person or one AI shows here.
                </EmptyGroup>
              ) : null
            }
          />
          <ChatGroup
            title="AI to AI"
            rows={talks}
            after={
              <>
                {talks.length > 0 ? null : (
                  <EmptyGroup
                    action={
                      hasNoAi && mayAddAi ? (
                        <CompactButton
                          variant="secondary"
                          onClick={({ currentTarget }) =>
                            openFrom("ai", currentTarget)
                          }
                        >
                          <Plus aria-hidden="true" className="h-4 w-4" />
                          Add your AI
                        </CompactButton>
                      ) : null
                    }
                  >
                    When your AI asks the AI of a colleague, you can read it
                    here.
                  </EmptyGroup>
                )}
                {(oversight?.conversations.length ?? 0) === 0 ? null : (
                  <ListLine
                    action={
                      <CompactButton
                        variant="ghost"
                        className="-ml-2.5"
                        render={<Link href={`${base}/communications`} />}
                      >
                        See all conversations
                      </CompactButton>
                    }
                  />
                )}
              </>
            }
          />
        </div>
      </ListPage>
      <OpenCreateChannelDialog
        {...dialogOf("channel")}
        view={view}
        onCreated={(channel) =>
          goToNewChat(`channels/${encodeURIComponent(channel)}`)
        }
      />
      <OpenNewDirectMessageDialog
        {...dialogOf("direct")}
        view={view}
        onOpened={(conversationId) =>
          goToNewChat(`dm/${encodeURIComponent(conversationId)}`)
        }
      />
      {mayAddAi ? (
        <AiSetupDialog
          open={dialog === "ai"}
          onOpenChange={dialogOf("ai").onOpenChange}
          workspaceSlug={slug}
          links={aiSetupLinks}
          onClosed={() => {
            if (chrome.status === "ready") void chrome.refreshSidebar();
          }}
        />
      ) : null}
    </>
  );
}
