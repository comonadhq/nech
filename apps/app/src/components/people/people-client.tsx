"use client";

import { CompactButton, ListPage, NoticeLine, useShortcut } from "@nech/ui";
import * as React from "react";
import type { AiSetupLinks } from "../../lib/env";
import type { PeoplePlace } from "../../lib/people-address";
import {
  findPeopleRow,
  type PeopleGroup,
  type PeopleRow,
} from "../../lib/people-list";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { AiSetupDialog } from "../ai-setup/ai-setup-dialog";
import { OpenShareDialog } from "../contacts/share-dialog";
import { useDecisionStores } from "../home/decision-store";
import { useListFocus } from "../list-page/use-list-focus";
import { useMayUseKeys } from "../list-page/use-may-use-keys";
import { useRowKeys } from "../list-page/use-row-keys";
import { useHeldWork } from "../work/use-held-work";
import { useNow } from "../use-now";
import { useWorkspaceChrome } from "../workspace-chrome";
import { GuestPane } from "./guest-pane";
import { LinksPane } from "./links-pane";
import type { PeopleNews } from "./pane-props";
import { ParticipantPane } from "./participant-pane";
import { PeopleBar, PeopleFilterLine } from "./people-header";
import { PeopleRows } from "./people-rows";
import { NobodyMatches, PeopleFailed, PeopleLoading } from "./people-states";
import { startProfileDraft } from "./profile-draft";
import { useIsPhone } from "../list-page/use-page-width";
import { useNewAi } from "./use-new-ai";
import { usePeopleAddress } from "./use-people-address";
import { usePeopleList } from "./use-people-list";
import { useKeepProfile, useStartProfileEdit } from "./use-profile";

export interface PeopleClientProps {
  readonly view: WorkspaceShellView;
  readonly aiSetupLinks: AiSetupLinks;
}

export function PeopleClient({
  view: firstView,
  aiSetupLinks,
}: PeopleClientProps): React.JSX.Element {
  const chrome = useWorkspaceChrome();
  const view = chrome.status === "ready" ? chrome.sidebar : firstView;
  const viewerId = view.viewer.participantId;
  const slug = view.workspace.slug;
  const address = usePeopleAddress();
  const { filters, open: place, openKey } = address;
  const [news, setNews] = React.useState<PeopleNews | null>(null);
  const drafts = useDecisionStores().find(view.workspace.id, viewerId).profiles;
  const [isAddingAi, setIsAddingAi] = React.useState(false);
  const [isInviting, setIsInviting] = React.useState(false);
  const inviteRef = React.useRef<HTMLButtonElement>(null);
  const [isPhone, measurePage] = useIsPhone();
  const nowMs = useNow() ?? 0;
  const {
    list,
    guests,
    connections,
    openLinkCount,
    isSettled,
    error,
    readError,
    refresh,
    readPeopleFirst,
  } = usePeopleList(view, filters, nowMs, setNews);
  const focus = useListFocus({
    openId: openKey,
    hasRows: list !== undefined,
  });
  const held = useHeldWork<PeopleRow, PeopleGroup>({
    latest: list?.shown,
    isSettled,
    viewKey: address.viewKey,
    isItemOpen: openKey !== null && !address.isClosing,
    listRef: focus.listRef,
  });
  const mayUseKeys = useMayUseKeys();
  useRowKeys(focus.listRef, openKey, mayUseKeys);
  useShortcut("escape", address.goToList, { when: () => openKey !== null });
  const keepProfile = useKeepProfile(slug, viewerId);
  const startEdit = useStartProfileEdit(view, (profile) => {
    const { participantId } = profile;
    keepProfile(profile);
    if (drafts.read(participantId) === undefined)
      drafts.write(participantId, startProfileDraft("details", profile));
  });

  function open(
    next: PeoplePlace,
    { detail }: { readonly detail: number } = { detail: 0 },
  ) {
    if (detail > 0) focus.openWithOnePress();
    setNews(null);
    address.openPlace(next);
  }
  function goOnTo(next: PeoplePlace) {
    focus.readNextRow();
    focus.keepOnNextMove();
    setNews(null);
    address.openPlace(next);
  }
  const openParticipant = (participantId: string) =>
    open({ kind: "participant", participantId });
  const showNewAi = useNewAi({
    openKey,
    readPeople: readPeopleFirst,
    onOpen: openParticipant,
    onTell: (participantId, name) =>
      setNews({
        text: `${name} is in Nech now.`,
        action: {
          label: "Open",
          onPress: () => goOnTo({ kind: "participant", participantId }),
        },
      }),
  });

  async function editProfile() {
    openParticipant(viewerId);
    await startEdit();
  }

  const mayAddAi = view.viewer.role !== "contact";
  const managedChannels = view.channels
    .filter(
      ({ archivedAt, conversationId }) =>
        archivedAt === null && guests.managed.has(conversationId),
    )
    .map(({ conversationId, name }) => ({ conversationId, name }));
  const header = {
    slug,
    filters,
    numbers: list?.numbers,
    topics: list?.topics ?? [],
    isPhone,
    mayAddAi,
    mayManageGuests: guests.mayManage,
    openLinkCount,
    titleRef: focus.summaryRef,
    inviteRef,
    onInvite: managedChannels.length === 0 ? null : () => setIsInviting(true),
    onChange: address.changeFilters,
    onClear: address.clearFilters,
    onAddAi: () => setIsAddingAi(true),
    onEditProfile: () => void editProfile(),
    onOpenLinks: () => open({ kind: "links" }, { detail: 1 }),
  };

  function renderPane(): React.ReactNode {
    if (place === null) return null;
    const common = {
      view,
      headingRef: focus.headingRef,
      nowMs,
      hrefOf: address.hrefOf,
      onOpen: goOnTo,
      onClose: address.goToList,
      onNews: setNews,
      onChanged: refresh,
    };
    if (place.kind === "links")
      return (
        <LinksPane
          {...common}
          mayManage={guests.mayManage}
          links={guests.links}
          hasReadFailed={guests.haveLinksFailed}
          onInvite={header.onInvite}
          onRetry={() => void guests.refresh()}
          managed={guests.managed}
          isBusy={guests.isBusy}
          failures={guests.linkFailures}
          onFailureClosed={guests.forgetFailure}
          onStop={guests.stopLink}
        />
      );
    const { participantId } = place;
    const row = findPeopleRow(list?.all ?? [], participantId);
    if (row?.type === "guest")
      return (
        <GuestPane
          key={participantId}
          {...common}
          guest={row.guest}
          read={guests.guestRead}
          isBusy={guests.isBusy}
          error={guests.failureOf(participantId)}
          onErrorClosed={() => guests.forgetFailureOf(participantId)}
          onAct={guests.act}
        />
      );
    return (
      <ParticipantPane
        key={participantId}
        {...common}
        participantId={participantId}
        drafts={drafts}
        guestRead={guests.guestRead}
        person={row?.type === "person" ? row.person : null}
        ai={row?.type === "ai" ? row.ai : null}
        trouble={row?.type === "ai" ? row.trouble : null}
        tasks={row?.type === "ai" ? row.tasks : null}
        connections={connections?.filter(
          (connection) => connection.participantId === participantId,
        )}
      />
    );
  }

  const failure = list === undefined || error === "" ? readError : error;
  const changes =
    held.changes === 0
      ? ""
      : held.changes === 1
        ? "One row changed."
        : `${held.changes} rows changed.`;
  const noticeAction =
    news?.action ??
    (failure !== ""
      ? { label: "Try again", onPress: () => void refresh() }
      : held.changes > 0
        ? { label: "Show", onPress: held.takeNewOrder }
        : null);

  return (
    <div ref={measurePage} className="h-full">
      <ListPage
        pane={renderPane()}
        bar={<PeopleBar {...header} />}
        filterLine={<PeopleFilterLine {...header} />}
        notice={
          <NoticeLine
            text={[news?.text ?? "", failure, changes]
              .filter((part) => part !== "")
              .join(" ")}
            action={
              noticeAction === null ? null : (
                <CompactButton variant="inverse" onClick={noticeAction.onPress}>
                  {noticeAction.label}
                </CompactButton>
              )
            }
          />
        }
      >
        <div ref={focus.listRef}>
          {list === undefined || (held.groups.length === 0 && !isSettled) ? (
            error === "" ? (
              <PeopleLoading />
            ) : (
              <PeopleFailed text={error} onRetry={() => void refresh()} />
            )
          ) : held.groups.length === 0 ? (
            <NobodyMatches
              filters={filters}
              onClearFilters={address.clearFilters}
            />
          ) : (
            <PeopleRows
              groups={held.groups}
              viewerId={viewerId}
              nowMs={nowMs}
              activeId={place === null ? null : openKey}
              viewKey={address.viewKey}
              showsEach={address.hasFilter}
              openLinkCount={openLinkCount}
              hrefOf={address.hrefOf}
              onOpen={open}
            />
          )}
        </div>
      </ListPage>
      {guests.dialog}
      <OpenShareDialog
        open={isInviting}
        onOpenChange={setIsInviting}
        findFocus={() =>
          isPhone ? focus.summaryRef.current : inviteRef.current
        }
        workspaceSlug={slug}
        channels={managedChannels}
        onChanged={() => void guests.refresh()}
      />
      {mayAddAi ? (
        <AiSetupDialog
          open={isAddingAi}
          onOpenChange={setIsAddingAi}
          workspaceSlug={slug}
          links={aiSetupLinks}
          onClosed={(participantId) => void showNewAi(participantId)}
        />
      ) : null}
    </div>
  );
}
