import {
  removeHiddenCharacters,
  topicLabel,
  type ParticipantProfileDto,
} from "@nech/contracts";
import { handle as isHandle } from "../../lib/dto-guards";
import { findLimitProblem } from "../../lib/item-actions";
import { findAll, type FieldProblem } from "../../lib/new-work";
import {
  addTypedTags,
  describeWrongWord,
  type AddedTags,
} from "../../lib/tag-list";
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
export type ProfileProblem = FieldProblem<ProfileField | null>;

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

const storeTags = (tags: readonly string[]): readonly string[] =>
  [...new Set(tags)].toSorted();

const toStoredProfile = (
  profile: ParticipantProfileDto,
): ParticipantProfileDto => ({
  ...profile,
  displayName: profile.displayName.trim(),
  handle: profile.handle.trim().toLowerCase(),
  description: removeHiddenCharacters(profile.description ?? "").trim() || null,
  capabilities: storeTags(profile.capabilities),
  knowledgeDomains: storeTags(profile.knowledgeDomains),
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

function listDifferences(
  one: ParticipantProfileDto,
  other: ParticipantProfileDto,
): ReadonlySet<ProfileField> {
  const [stored, otherStored] = [toStoredProfile(one), toStoredProfile(other)];
  return new Set(
    FIELDS.filter((field) => !isSame(stored[field], otherStored[field])),
  );
}

function pickFields(
  base: ParticipantProfileDto,
  pick: <Field extends ProfileField>(
    field: Field,
  ) => ParticipantProfileDto[Field],
): ParticipantProfileDto {
  return {
    ...base,
    displayName: pick("displayName"),
    handle: pick("handle"),
    description: pick("description"),
    capabilities: pick("capabilities"),
    knowledgeDomains: pick("knowledgeDomains"),
    ownerParticipantId: pick("ownerParticipantId"),
  };
}

export const hasTyped = ({
  observed,
  edited,
  typed,
}: ProfileFormDraft): boolean =>
  listDifferences(observed, edited).size > 0 ||
  `${typed.capabilities}${typed.knowledgeDomains}`.trim() !== "";

export const hasUnsavedText = (draft: ProfileDraft): boolean =>
  draft.kind === "ask" ? draft.text.trim() !== "" : hasTyped(draft);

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

export const addProfileTags = (
  { edited, typed }: Pick<ProfileFormDraft, "edited" | "typed">,
  field: TagName,
): AddedTags =>
  addTypedTags({ tags: edited[field], typed: typed[field] }, MAX_TAGS);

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
  const { tags, rest } = addProfileTags(draft, field);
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
  const typed = listDifferences(observed, edited);
  const notSaved = listDifferences(edited, newer);
  const changed = listDifferences(observed, newer);
  return {
    ...draft,
    observed: newer,
    edited: pickFields(newer, (field) =>
      typed.has(field) ? edited[field] : newer[field],
    ),
    undecided: FIELDS.filter(
      (field) =>
        typed.has(field) &&
        notSaved.has(field) &&
        (undecided.includes(field) || changed.has(field)),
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
  const { observed } = draft;
  const topics = addProfileTags(draft, "knowledgeDomains");
  const skills = addProfileTags(draft, "capabilities");
  const stored = toStoredProfile({
    ...draft.edited,
    capabilities: skills.tags,
    knowledgeDomains: topics.tags,
  });
  const typed = listDifferences(observed, stored);
  return {
    ...draft,
    typed: { capabilities: skills.rest, knowledgeDomains: topics.rest },
    edited: pickFields(stored, (field) =>
      typed.has(field) ? stored[field] : observed[field],
    ),
  };
}

function findNameProblem(name: string): string | null {
  if (name === "") return "Write a name.";
  return /\p{Cc}/u.test(name)
    ? "The name has a character that nobody can see. Write it again."
    : findLimitProblem(name, MAX_NAME);
}

export function findTagProblems(
  draft: ProfileFormDraft,
  fields: readonly TagName[],
): readonly ProfileProblem[] {
  const names = { knowledgeDomains: "Topics", capabilities: "Skills" } as const;
  return findAll(
    fields.map(
      (field) =>
        [
          field,
          addProfileTags(draft, field).problem,
          describeWrongWord(names[field]),
        ] as const,
    ),
  );
}

export function findProfileProblems(
  draft: ProfileFormDraft,
  isSelf: boolean,
): readonly ProfileProblem[] {
  const { form, observed, edited } = draft;
  if (!hasTyped(draft)) return [{ field: null, text: "You changed nothing." }];
  if (form === "name")
    return findAll([
      [
        "displayName",
        findNameProblem(edited.displayName),
        "Change the name first.",
      ],
    ]);
  const problems = [
    ...findAll<ProfileField>([
      [
        "handle",
        isHandle(edited.handle)
          ? null
          : "Use 2 to 32 small letters or digits. A word such as all or here is not free.",
        "Change the name after the @ first.",
      ],
      [
        "description",
        findLimitProblem(edited.description ?? "", MAX_DESCRIPTION),
        "Make the text shorter first.",
      ],
    ]),
    ...findTagProblems(draft, ["knowledgeDomains", "capabilities"]),
  ];
  return problems.length === 0 &&
    resolveProfileSavePatch({ self: isSelf, observed, edited }) === undefined
    ? [
        {
          field: null,
          text: "Nech cannot save this. Look at each field again.",
        },
      ]
    : problems;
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
