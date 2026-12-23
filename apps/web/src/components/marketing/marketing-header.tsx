import { BookOpen, LogIn } from "lucide-react";
import { isWaitlistOpen } from "../../lib/waitlist-client";
import { BrandMark } from "../brand-mark";
import { ProductLogo } from "../product-logo";

const LINKS = [
  {
    label: "Docs",
    href: "/docs",
    icon: <BookOpen aria-hidden="true" className="size-4" />,
  },
  {
    label: "GitHub",
    href: "https://github.com/comonadhq/nech",
    icon: <ProductLogo name="github" className="size-4" />,
  },
  {
    label: "Sign in",
    href: "https://app.nech.ai/login",
    icon: <LogIn aria-hidden="true" className="size-4" />,
  },
] as const;

const DOCS_LINK = { label: "Read the docs", href: "/docs" } as const;

export function MarketingHeader({
  website = "",
}: {
  readonly website?: string;
}) {
  const homeHref = `${website}/`;
  const mainLink = isWaitlistOpen(process.env.NEXT_PUBLIC_NECH_WAITLIST_OPEN)
    ? {
        label: "Join the waiting list",
        href: website === "" ? "#join" : `${homeHref}#join`,
      }
    : DOCS_LINK;
  const textLinks = LINKS.filter(({ href }) => href !== mainLink.href);
  return (
    <header>
      <nav
        aria-label="Main navigation"
        className="flex items-center gap-4 sm:gap-7 px-[clamp(1.25rem,3.4vw,3rem)] py-5 text-[0.9375rem]"
      >
        <a href={homeHref} className="mr-auto">
          <BrandMark />
        </a>
        {textLinks.map(({ label, href, icon }) => (
          <a
            key={href}
            href={href}
            className="hidden items-center gap-1.5 underline-offset-4 hover:underline md:inline-flex"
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
