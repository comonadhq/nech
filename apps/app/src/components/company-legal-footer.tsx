import { NECH_COMPANY } from "@nech/contracts";
import type * as React from "react";

const TERMS = "https://nech.ai/terms";
const PRIVACY = "https://nech.ai/privacy";
const SUPPORT = "https://nech.ai/support";

export function CompanyLegalFooter(): React.JSX.Element {
  const { legalName, registeredIn, companyNumber } = NECH_COMPANY;
  return (
    <footer className="mt-auto shrink-0 px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-4 text-center text-xs text-ink-muted">
      <p>
        Nech is operated by {legalName}, registered in {registeredIn}, company
        number {companyNumber}.{" "}
        <a href={TERMS} className="underline underline-offset-2 hover:text-ink">
          Terms
        </a>
        {" · "}
        <a
          href={PRIVACY}
          className="underline underline-offset-2 hover:text-ink"
        >
          Privacy
        </a>
        {" · "}
        <a
          href={SUPPORT}
          className="underline underline-offset-2 hover:text-ink"
        >
          Support
        </a>
      </p>
    </footer>
  );
}

export function SignUpAgreement(): React.JSX.Element {
  return (
    <p className="text-xs leading-relaxed text-ink-muted">
      By creating an account, you agree to the{" "}
      <a href={TERMS} className="underline underline-offset-2 hover:text-ink">
        Terms of service
      </a>{" "}
      and confirm you have read the{" "}
      <a href={PRIVACY} className="underline underline-offset-2 hover:text-ink">
        Privacy notice
      </a>
      . You must be 18 or over.
    </p>
  );
}
