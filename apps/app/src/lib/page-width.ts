export const PHONE_BELOW_REM = 32;

export interface PageWidth {
  readonly px: number;
  readonly remPx: number;
}

export const isPhoneWidth = ({ px, remPx }: PageWidth): boolean =>
  px < PHONE_BELOW_REM * remPx;
