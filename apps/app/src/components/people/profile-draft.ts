import { topicLabel, type ParticipantProfileDto } from "@nech/contracts";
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

export type SaveState =
  | { readonly kind: "typing" }
  | { readonly kind: "saving" }
  | { readonly kind: "unknown" }
  | { readonly kind: "changed"; readonly text: string }
  | { readonly kind: "refused"; readonly text: string };

export interface ProfileFormDraft {
  readonly kind: "profile";
  readonly form: ProfileForm;
  readonly observed: ParticipantProfileDto;
  readonly edited: ParticipantProfileDto;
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
}: Pick<ProfileFormDraft, "observed" | "edited">): boolean =>
  FIELDS.some((field) => !isSame(observed[field], edited[field]));

export const isLocked = ({ save }: ProfileFormDraft): boolean =>
  save.kind === "saving" || save.kind === "unknown";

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

export function settleConflict(
  draft: ProfileFormDraft,
  newer: ParticipantProfileDto,
): ProfileFormDraft | "already_saved" {
  if (!hasTyped(loadNewerProfile(draft, newer))) return "already_saved";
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
  const { observed, edited } = draft;
  const description = edited.description?.trim() ?? "";
  return {
    ...draft,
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
  const { form, observed, edited } = draft;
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
