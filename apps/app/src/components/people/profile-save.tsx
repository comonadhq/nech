"use client";

import type { ParticipantProfileDto } from "@nech/contracts";
import * as React from "react";
import { isAmbiguousSubmissionStatus } from "../../lib/m4-client-model";
import {
  parseGetParticipantResponse,
  type SavedProfileResponse,
} from "../../lib/m5-client-model";
import type { FieldProblem } from "../../lib/new-work";
import { buildPeopleHref } from "../../lib/people-address";
import { readJsonSafe } from "../../lib/shared";
import { fetchWorkspaceApi } from "../../lib/workspace-fetch";
import { submitProfilePatch } from "../agents/agents-api";
import {
  describeUnsentOwnerMessages,
  previewOwnerChange,
  resolveProfileSavePatch,
} from "../agents/agents-model";
import { useShownItem } from "../home/decision-store";
import { useItemDraft } from "../use-item-draft";
import { useWorkspaceChrome } from "../workspace-chrome";
import type { ParticipantPaneProps } from "./pane-props";
import {
  addTypedTags,
  changeProfileDraft,
  cleanProfileDraft,
  EMPTY_ASK,
  findProfileProblem,
  hasTyped,
  isBusy,
  isLocked,
  isSavedIn,
  loadNewerProfile,
  settleConflict,
  SOMEBODY_CHANGED_IT,
  startProfileDraft,
  takeSavedValue,
  takeTypedTags,
  typeTags,
  type ProfileDraft,
  type ProfileField,
  type ProfileForm,
  type ProfileFormDraft,
  type TagName,
} from "./profile-draft";
import { readNewestProfile, useKeepProfile } from "./use-profile";

export type SaveOutcome =
  | ({ readonly kind: "saved" } & SavedProfileResponse)
  | { readonly kind: "conflict" }
  | { readonly kind: "unknown" }
  | { readonly kind: "refused"; readonly text: string };

const SAVED_ALREADY =
  "Nech saved your changes already, so it could not discard them.";

const readForm = (draft: ProfileDraft): ProfileFormDraft | null =>
  draft.kind === "profile" ? draft : null;

function describeRefusal(status: number): string {
  switch (status) {
    case 400:
      return "Nech cannot save this. Look at each field again.";
    case 402:
      return "The Workspace is read-only now, or its plan has reached a limit.";
    case 403:
      return "You cannot change this profile any more.";
    case 404:
      return "This person or AI is not in the Workspace any more.";
    default:
      return "Nech did not save this. Try again in a minute.";
  }
}

const settleFailure = (status: number | null): SaveOutcome =>
  isAmbiguousSubmissionStatus(status)
    ? { kind: "unknown" }
    : status === 409
      ? { kind: "conflict" }
      : { kind: "refused", text: describeRefusal(status ?? 0) };

async function saveName(
  workspaceSlug: string,
  { observed, edited }: ProfileFormDraft,
): Promise<SaveOutcome> {
  let response: Response;
  try {
    response = await fetchWorkspaceApi(
      `/api/workspaces/${encodeURIComponent(workspaceSlug)}/participants/${encodeURIComponent(observed.participantId)}/rename`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          displayName: edited.displayName,
          expectedRevision: observed.profileRevision,
        }),
      },
    );
  } catch {
    return { kind: "unknown" };
  }
  if (response.status === 401) window.location.assign("/login");
  if (!response.ok) return settleFailure(response.status);
  const saved = parseGetParticipantResponse(await readJsonSafe(response));
  return saved === undefined
    ? { kind: "unknown" }
    : { kind: "saved", ...saved };
}

export async function saveProfile(
  workspaceSlug: string,
  isSelf: boolean,
  draft: ProfileFormDraft,
): Promise<SaveOutcome> {
  if (draft.form === "name") return saveName(workspaceSlug, draft);
  const { observed, edited } = draft;
  const patch = resolveProfileSavePatch({ self: isSelf, observed, edited });
  if (patch === undefined) return settleFailure(400);
  const result = await submitProfilePatch({
    workspaceSlug,
    self: isSelf,
    participantId: observed.participantId,
    patch,
  });
  return result.ok
    ? { kind: "saved", ...result.data }
    : settleFailure(result.status);
}

function describeSaved(
  { observed, form }: ProfileFormDraft,
  { displayName }: ParticipantProfileDto,
  isSelf: boolean,
): string {
  if (isSelf) return "Your profile is saved.";
  return form === "name"
    ? `${observed.displayName} has the name ${displayName} now.`
    : `The profile of ${displayName} is saved.`;
}

export function useProfileForm({
  view,
  participantId,
  drafts,
  onNews,
  onChanged,
}: Pick<
  ParticipantPaneProps,
  "view" | "participantId" | "drafts" | "onNews" | "onChanged"
>) {
  const workspaceSlug = view.workspace.slug;
  const isSelf = participantId === view.viewer.participantId;
  const chrome = useWorkspaceChrome();
  const keepProfile = useKeepProfile(workspaceSlug, participantId);
  const {
    draft: kept,
    read,
    write,
    forget,
  } = useItemDraft<ProfileDraft>(drafts, participantId, EMPTY_ASK);
  const draft = readForm(kept);
  const tellNotSaved = useShownItem({
    workspaceId: view.workspace.id,
    itemId: participantId,
    href: buildPeopleHref(workspaceSlug, {
      open: { kind: "participant", participantId },
    }),
  });
  const tellRefusal = (
    { observed }: ProfileFormDraft,
    refusal: string | null,
  ) =>
    tellNotSaved({
      itemName: isSelf
        ? "Your profile"
        : `The profile of ${observed.displayName}`,
      refusal,
    });
  function keepNotSaved(next: ProfileFormDraft) {
    write(next);
    tellRefusal(next, "text" in next.save ? next.save.text : null);
  }
  const [problem, setProblem] =
    React.useState<FieldProblem<ProfileField | null> | null>(null);
  const ownerChange =
    draft === null || draft.form === "name"
      ? null
      : previewOwnerChange({
          viewer: view.viewer,
          profile: draft.observed,
          nextOwnerId: draft.edited.ownerParticipantId,
          people: view.participants,
        });

  async function finish(
    saved: ProfileFormDraft,
    { participant, unsentOwnerMessages = [] }: SavedProfileResponse,
    done = describeSaved(saved, participant, isSelf),
  ) {
    forget();
    keepProfile(participant);
    const { displayName } = participant;
    const unsent = describeUnsentOwnerMessages(
      { agentName: displayName, recipientIds: unsentOwnerMessages },
      view.participants,
    );
    onNews({ text: unsent === "" ? done : unsent });
    await Promise.all([
      onChanged(),
      chrome.status === "ready" ? chrome.refreshSidebar() : null,
    ]);
  }

  const readNewest = () => readNewestProfile({ workspaceSlug, participantId });

  async function settle(sent: ProfileFormDraft, outcome: SaveOutcome) {
    switch (outcome.kind) {
      case "saved":
        await finish(sent, outcome);
        return;
      case "refused":
        keepNotSaved({ ...sent, save: outcome });
        return;
      case "unknown":
        keepNotSaved({ ...sent, save: { kind: "unknown" } });
        return;
      case "conflict": {
        const newest = await readNewest();
        const settled =
          newest === null
            ? {
                ...sent,
                save: { kind: "changed" as const, text: SOMEBODY_CHANGED_IT },
              }
            : settleConflict(sent, newest);
        if (settled !== "already_saved") keepNotSaved(settled);
        else if (newest !== null) await finish(sent, { participant: newest });
        return;
      }
      default: {
        const unhandled: never = outcome;
        return unhandled;
      }
    }
  }

  function prepare(): ProfileFormDraft | null {
    const now = readForm(read());
    if (now === null || isBusy(now)) return null;
    const clean = cleanProfileDraft(now);
    const found = findProfileProblem(clean, isSelf);
    setProblem(found);
    return found === null ? clean : null;
  }

  async function save() {
    const ready = prepare();
    if (ready === null) return;
    write({ ...ready, save: { kind: "saving" } });
    await settle(ready, await saveProfile(workspaceSlug, isSelf, ready));
  }

  async function loadNew() {
    const newest = await readNewest();
    const now = readForm(read());
    if (now === null || isLocked(now)) return;
    write(
      newest === null
        ? {
            ...now,
            save: {
              kind: "changed",
              text: "Nech could not read the new profile. Your text is still here.",
            },
          }
        : loadNewerProfile(now, newest),
    );
  }

  function bringBack(discarded: ProfileFormDraft) {
    const now = readForm(read());
    if (now !== null && hasTyped(cleanProfileDraft(now)))
      onNews({
        text: "You have a newer text here. Nech did not replace it.",
        action: { label: "Bring back", onPress: () => bringBack(discarded) },
      });
    else {
      write(discarded);
      onNews({ text: "Your changes are back." });
    }
  }

  function throwAway(discarded: ProfileFormDraft) {
    forget();
    if (hasTyped(cleanProfileDraft(discarded)))
      onNews({
        text: "Your changes are gone.",
        action: { label: "Bring back", onPress: () => bringBack(discarded) },
      });
  }

  async function discard() {
    const discarded = readForm(read());
    if (discarded === null || isBusy(discarded)) return;
    setProblem(null);
    if (discarded.save.kind !== "unknown") {
      throwAway(discarded);
      return;
    }
    write({ ...discarded, save: { kind: "checking" } });
    const newest = await readNewest();
    if (newest === null) {
      keepNotSaved(discarded);
      onNews({
        text: "Nech does not know if your changes are saved. Check your connection and try again.",
      });
    } else if (isSavedIn(discarded, newest)) {
      tellRefusal(discarded, SAVED_ALREADY);
      await finish(discarded, { participant: newest }, SAVED_ALREADY);
    } else {
      keepProfile(newest);
      throwAway({ ...discarded, save: { kind: "typing" } });
    }
  }

  return {
    draft,
    isSelf,
    problem,
    ownerChange,
    start: (form: ProfileForm, profile: ParticipantProfileDto) =>
      write(startProfileDraft(form, profile)),
    change: (change: Partial<Pick<ParticipantProfileDto, ProfileField>>) => {
      const now = readForm(read());
      setProblem(null);
      if (now !== null) write(changeProfileDraft(now, change));
    },
    type: (field: TagName, text: string) => {
      const now = readForm(read());
      setProblem(null);
      if (now !== null) write(typeTags(now, field, text));
    },
    endTyping: (field: TagName) => {
      const now = readForm(read());
      if (now === null || now.typed[field].trim() === "") return;
      const text = addTypedTags(now.edited[field], now.typed[field]).problem;
      write(takeTypedTags(now, field));
      setProblem(text === null ? null : { field, text });
    },
    takeSaved: (field: ProfileField) => {
      const now = readForm(read());
      if (now !== null) write(takeSavedValue(now, field));
    },
    isReady: () => prepare() !== null,
    save,
    loadNew,
    discard,
  };
}

export type ProfileFormState = ReturnType<typeof useProfileForm>;
