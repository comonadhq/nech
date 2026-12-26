import {
  readTopicList,
  topicLabel,
  type ParticipantProfileDto,
} from "@nech/contracts";
import { handle as isHandle } from "../../lib/dto-guards";
import { findLimitProblem } from "../../lib/item-actions";
import { findFirst, type FieldProblem } from "../../lib/new-work";
import { resolveProfileSavePatch } from "../agents/agents-model";

export type ProfileForm = "details" | "name";

const FIELDS = [
  "displayName",
  "handle",
  "description",
  "capabilities",
  "knowledgeDomains",
  "ownerParticipantId",
] as const satisfies readonly (keyof ParticipantProfileDto)[];
export type ProfileField = (typeof FIELDS)[number];
export type TagName = "capabilities" | "knowledgeDomains";

export type SaveState =
  | { readonly kind: "typing" }
  | { readonly kind: "saving" }
  | { readonly kind: "checking" }
  | { readonly kind: "unknown" }
  | { readonly kind: "changed"; readonly text: string }
  | { readonly kind: "refused"; readonly text: string };

export interface ProfileFormDraft {
  readonly kind: "profile";
  readonly form: ProfileForm;
  readonly observed: ParticipantProfileDto;
  readonly edited: ParticipantProfileDto;
  readonly typed: Readonly<Record<TagName, string>>;
  readonly undecided: readonly ProfileField[];
  readonly save: SaveState;
}

export interface AskDraft {
  readonly kind: "ask";
  readonly text: string;
  readonly key: string | null;
  readonly state: "typing" | "sending" | "unknown";
  readonly refusal: string | null;
}

export type ProfileDraft = ProfileFormDraft | AskDraft;

const MAX_NAME = 120;
const MAX_DESCRIPTION = 500;
export const MAX_TAGS = 32;
export const SOMEBODY_CHANGED_IT =
  "Somebody changed this profile. Your text is still here.";
const NAME_IS_TAKEN =
  "Somebody else has this name after the @. Choose a different one.";

export const EMPTY_ASK: AskDraft = {
  kind: "ask",
  text: "",
  key: null,
  state: "typing",
  refusal: null,
};

export const askKeyOf = (participantId: string): string =>
  `ask ${participantId}`;

export const startProfileDraft = (
  form: ProfileForm,
  profile: ParticipantProfileDto,
): ProfileFormDraft => ({
  kind: "profile",
  form,
  observed: profile,
  edited: profile,
  typed: { capabilities: "", knowledgeDomains: "" },
  undecided: [],
  save: { kind: "typing" },
});

function isSame(
  one: string | null | readonly string[],
  other: string | null | readonly string[],
): boolean {
  if (one === null || other === null) return one === other;
  if (typeof one === "string" || typeof other === "string")
    return one === other;
  return (
    one.length === other.length &&
    one.every((value, place) => value === other[place])
  );
}

export const hasTyped = ({
  observed,
  edited,
  typed,
}: ProfileFormDraft): boolean =>
  FIELDS.some((field) => !isSame(observed[field], edited[field])) ||
  `${typed.capabilities}${typed.knowledgeDomains}`.trim() !== "";

export const isBusy = ({ save }: ProfileFormDraft): boolean =>
  save.kind === "saving" || save.kind === "checking";

export const isLocked = (draft: ProfileFormDraft): boolean =>
  isBusy(draft) || draft.save.kind === "unknown";

export function changeProfileDraft(
  draft: ProfileFormDraft,
  change: Partial<Pick<ParticipantProfileDto, ProfileField>>,
): ProfileFormDraft {
  if (isLocked(draft)) return draft;
  return {
    ...draft,
    edited: { ...draft.edited, ...change },
    save: draft.save.kind === "changed" ? draft.save : { kind: "typing" },
  };
}

interface AddedTags {
  readonly tags: readonly string[];
  readonly rest: string;
  readonly problem: string | null;
}

export function addTypedTags(
  known: readonly string[],
  typed: string,
): AddedTags {
  const { topics, dropped } = readTopicList(typed);
  const all = [...new Set([...known, ...topics])];
  const rest = [...all.slice(MAX_TAGS), ...dropped].join(", ");
  const isFull = all.length > MAX_TAGS || topics.length === MAX_TAGS;
  return {
    tags: all.slice(0, MAX_TAGS),
    rest,
    problem:
      rest === ""
        ? null
        : isFull
          ? `Nech keeps ${MAX_TAGS} here at most. Remove one before you add ${rest}.`
          : `Nech cannot save ${rest}. Use only the letters a to z, digits and hyphens, and 64 characters at most.`,
  };
}

export function typeTags(
  draft: ProfileFormDraft,
  field: TagName,
  text: string,
): ProfileFormDraft {
  return isLocked(draft)
    ? draft
    : {
        ...changeProfileDraft(draft, {}),
        typed: { ...draft.typed, [field]: text },
      };
}

export function takeTypedTags(
  draft: ProfileFormDraft,
  field: TagName,
): ProfileFormDraft {
  if (draft.typed[field].trim() === "") return draft;
  const { tags, rest } = addTypedTags(draft.edited[field], draft.typed[field]);
  return typeTags(changeProfileDraft(draft, { [field]: tags }), field, rest);
}

export function takeSavedValue(
  draft: ProfileFormDraft,
  field: ProfileField,
): ProfileFormDraft {
  return {
    ...changeProfileDraft(draft, { [field]: draft.observed[field] }),
    undecided: draft.undecided.filter((other) => other !== field),
  };
}

export function loadNewerProfile(
  draft: ProfileFormDraft,
  newer: ParticipantProfileDto,
): ProfileFormDraft {
  const { observed, edited, undecided } = draft;
  const isTyped = (field: ProfileField) =>
    !isSame(edited[field], observed[field]);
  const keep = <Field extends ProfileField>(
    field: Field,
  ): ParticipantProfileDto[Field] =>
    isTyped(field) ? edited[field] : newer[field];
  return {
    ...draft,
    observed: newer,
    edited: {
      ...newer,
      displayName: keep("displayName"),
      handle: keep("handle"),
      description: keep("description"),
      capabilities: keep("capabilities"),
      knowledgeDomains: keep("knowledgeDomains"),
      ownerParticipantId: keep("ownerParticipantId"),
    },
    undecided: FIELDS.filter(
      (field) =>
        isTyped(field) &&
        !isSame(edited[field], newer[field]) &&
        (undecided.includes(field) || !isSame(observed[field], newer[field])),
    ),
    save: { kind: "typing" },
  };
}

export const isSavedIn = (
  draft: ProfileFormDraft,
  newer: ParticipantProfileDto,
): boolean => !hasTyped(loadNewerProfile(draft, newer));

export function settleConflict(
  draft: ProfileFormDraft,
  newer: ParticipantProfileDto,
): ProfileFormDraft | "already_saved" {
  if (isSavedIn(draft, newer)) return "already_saved";
  const { observed, edited } = draft;
  const isNameTaken =
    newer.profileRevision === observed.profileRevision &&
    edited.handle !== observed.handle;
  return {
    ...draft,
    save: isNameTaken
      ? { kind: "refused", text: NAME_IS_TAKEN }
      : { kind: "changed", text: SOMEBODY_CHANGED_IT },
  };
}

export function cleanProfileDraft(draft: ProfileFormDraft): ProfileFormDraft {
  const { observed, edited, typed } = draft;
  const description = edited.description?.trim() ?? "";
  const topics = addTypedTags(edited.knowledgeDomains, typed.knowledgeDomains);
  const skills = addTypedTags(edited.capabilities, typed.capabilities);
  return {
    ...draft,
    typed: { capabilities: skills.rest, knowledgeDomains: topics.rest },
    edited: {
      ...edited,
      displayName: edited.displayName.trim(),
      handle: edited.handle.trim().toLowerCase(),
      description:
        edited.description === observed.description
          ? observed.description
          : description === ""
            ? null
            : description,
      capabilities: skills.tags,
      knowledgeDomains: topics.tags,
    },
  };
}

function findNameProblem(name: string): string | null {
  if (name === "") return "Write a name.";
  return /\p{Cc}/u.test(name)
    ? "The name has a character that nobody can see. Write it again."
    : findLimitProblem(name, MAX_NAME);
}

export function findProfileProblem(
  draft: ProfileFormDraft,
  isSelf: boolean,
): FieldProblem<ProfileField | null> | null {
  const { form, observed, edited, typed } = draft;
  if (!hasTyped(draft)) return { field: null, text: "You changed nothing." };
  if (form === "name")
    return findFirst<ProfileField>([
      ["displayName", findNameProblem(edited.displayName)],
    ]);
  const problem = findFirst<ProfileField>([
    [
      "handle",
      isHandle(edited.handle)
        ? null
        : "Use 2 to 32 small letters or digits. A word such as all or here is not free.",
    ],
    [
      "description",
      findLimitProblem(edited.description ?? "", MAX_DESCRIPTION),
    ],
    [
      "knowledgeDomains",
      addTypedTags(edited.knowledgeDomains, typed.knowledgeDomains).problem,
    ],
    [
      "capabilities",
      addTypedTags(edited.capabilities, typed.capabilities).problem,
    ],
  ]);
  if (problem !== null) return problem;
  return resolveProfileSavePatch({ self: isSelf, observed, edited }) ===
    undefined
    ? { field: null, text: "Nech cannot save this. Look at each field again." }
    : null;
}

export function describeSavedValue(
  field: ProfileField,
  profile: ParticipantProfileDto,
  nameOf: (participantId: string) => string,
): string {
  switch (field) {
    case "displayName":
      return profile.displayName;
    case "handle":
      return `@${profile.handle}`;
    case "description":
      return profile.description ?? "no text";
    case "capabilities":
      return profile.capabilities.join(", ") || "nothing";
    case "knowledgeDomains":
      return profile.knowledgeDomains.map(topicLabel).join(", ") || "nothing";
    case "ownerParticipantId":
      return profile.ownerParticipantId === null
        ? "nobody"
        : nameOf(profile.ownerParticipantId);
    default: {
      const unhandled: never = field;
      return unhandled;
    }
  }
}
