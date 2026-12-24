import { NECH_BRAND_NAME, NECH_COMPANY } from "@nech/contracts";
import { SIGN_IN_URL, SOURCE_URL, STATUS_URL } from "../lib/links";
import { CurrentLink } from "./current-link";

const FOOTER_LINKS = [
  { href: "/about", label: "About" },
  { href: "/docs", label: "Docs" },
  { href: "/updates", label: "Updates" },
  { href: "/changelog", label: "Changelog" },
  { href: SOURCE_URL, label: "GitHub" },
  { href: STATUS_URL, label: "Status" },
  { href: "/support", label: "Support" },
  { href: "/privacy", label: "Privacy" },
  { href: "/terms", label: "Terms" },
  { href: SIGN_IN_URL, label: "Sign in" },
] as const;

const FOOTER_LINK_CLASS =
  "inline-block py-1 text-ink underline underline-offset-4 hover:decoration-2";

function CompanyDetails() {
  const {
    legalName,
    registeredIn,
    companyNumber,
    vatNumber,
    registeredOffice,
    contactEmail,
  } = NECH_COMPANY;
  return (
    <address className="flex flex-col items-start gap-1 not-italic">
      <p className="mb-0 text-ink">
        {`${NECH_BRAND_NAME} is operated by ${legalName}.`}
      </p>
      <p className="mb-0">
        {`Registered in ${registeredIn}, company number ${companyNumber}. VAT number ${vatNumber}.`}
      </p>
      <p className="mb-0">{`Registered office: ${registeredOffice}.`}</p>
      <a className={FOOTER_LINK_CLASS} href={`mailto:${contactEmail}`}>
        {contactEmail}
      </a>
    </address>
  );
}

export function SiteFooter() {
  return (
    <footer className="border-t border-edge text-sm text-ink-muted">
      <div className="flex flex-col gap-6 mk-gutter py-10 md:flex-row md:justify-between md:gap-12">
        <CompanyDetails />
        <nav aria-label="Footer navigation">
          <ul className="flex flex-wrap gap-x-6 gap-y-2">
            {FOOTER_LINKS.map(({ href, label }) => (
              <li key={href}>
                <CurrentLink className={FOOTER_LINK_CLASS} href={href}>
                  {label}
                </CurrentLink>
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </footer>
  );
}
