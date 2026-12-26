import type { ParticipantProfileDto } from "@nech/contracts";

export type ProfileForm = "details" | "name";

export interface ProfileDraft {
  readonly form: ProfileForm;
  readonly observed: ParticipantProfileDto;
  readonly edited: ParticipantProfileDto;
}

export const startProfileDraft = (
  form: ProfileForm,
  profile: ParticipantProfileDto,
): ProfileDraft => ({ form, observed: profile, edited: profile });
