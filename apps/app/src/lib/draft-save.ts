export type DraftSave =
  | { readonly kind: "none" }
  | { readonly kind: "runs" }
  | {
      readonly kind: "failed";
      readonly message: string;
      readonly isUnknown?: true | undefined;
      readonly sent?: string | undefined;
    };

export const NOT_SENT: DraftSave = { kind: "none" };

export const readSaveError = (save: DraftSave | undefined): string | null =>
  save?.kind === "failed" ? save.message : null;
