import { SOURCE_URL } from "../../lib/links";
import { isWaitlistOpen } from "../../lib/waitlist-client";
import { WaitlistForm, type WaitlistFormTone } from "./waitlist-form";

const OPEN_LINKS = [
  { href: "/docs", label: "Read the docs" },
  { href: SOURCE_URL, label: "Read the source" },
] as const;

function ClosedNotice() {
  return (
    <div className="grid gap-3">
      <p className="text-lg/snug font-medium">The waiting list opens soon.</p>
      <ul className="flex flex-wrap gap-x-6 gap-y-2">
        {OPEN_LINKS.map(({ href, label }) => (
          <li key={href}>
            <a href={href} className="underline underline-offset-4">
              {label}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function WaitlistAction({ tone }: { readonly tone: WaitlistFormTone }) {
  return isWaitlistOpen(process.env.NEXT_PUBLIC_NECH_WAITLIST_OPEN) ? (
    <WaitlistForm tone={tone} />
  ) : (
    <ClosedNotice />
  );
}
