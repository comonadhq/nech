import { BookOpen, LogIn } from "lucide-react";
import { isWaitlistOpen } from "../../lib/waitlist-client";
import { BrandMark } from "../brand-mark";
import { ProductLogo } from "../product-logo";

export const SIGN_IN_URL = "https://app.nech.ai/login";

const LINKS = [
  {
    label: "Docs",
    href: "/docs",
    icon: <BookOpen aria-hidden="true" className="size-4 max-sm:hidden" />,
    visibility: "inline-flex",
  },
  {
    label: "GitHub",
    href: "https://github.com/comonadhq/nech",
    icon: <ProductLogo name="github" className="size-4" />,
    visibility: "hidden md:inline-flex",
  },
  {
    label: "Sign in",
    href: SIGN_IN_URL,
    icon: <LogIn aria-hidden="true" className="size-4" />,
    visibility: "hidden md:inline-flex",
  },
] as const;

const DOCS_LINK = { label: "Read the docs", href: "/docs" } as const;
const SIGN_IN_LINK = { label: "Sign in", href: SIGN_IN_URL } as const;

export function MarketingHeader({
  website = "",
}: {
  readonly website?: string;
}) {
  const isLanding = website === "";
  const homeHref = `${website}/`;
  const closedListLink = isLanding ? DOCS_LINK : SIGN_IN_LINK;
  const mainLink = isWaitlistOpen(process.env.NEXT_PUBLIC_NECH_WAITLIST_OPEN)
    ? {
        label: "Join the waiting list",
        href: isLanding ? "#join" : `${homeHref}#join`,
      }
    : closedListLink;
  const textLinks = LINKS.filter(({ href }) => href !== mainLink.href);
  return (
    <header>
      <nav
        aria-label="Main navigation"
        className="flex flex-wrap items-center justify-end gap-x-4 gap-y-3 sm:gap-x-7 px-[clamp(1.25rem,3.4vw,3rem)] py-5 text-[0.9375rem]"
      >
        <a href={homeHref} className="mr-auto">
          <BrandMark />
        </a>
        {textLinks.map(({ label, href, icon, visibility }) => (
          <a
            key={href}
            href={href}
            className={`${visibility} items-center gap-1.5 py-2 underline-offset-4 hover:underline`}
          >
            {icon}
            {label}
          </a>
        ))}
        <a
          href={mainLink.href}
          className="rounded-full bg-ink px-4 py-2.5 text-sm font-medium whitespace-nowrap text-canvas hover:bg-ink-secondary sm:px-4.5 sm:text-[0.9375rem]"
        >
          {mainLink.label}
        </a>
      </nav>
    </header>
  );
}
