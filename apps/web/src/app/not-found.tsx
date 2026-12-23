import { NECH_WEBSITE_URL, shareOpenGraph } from "@nech/contracts";
import { UnpluggedCord } from "../components/docs/unplugged-cord";
import { SiteShell } from "../components/site-header";

export const metadata = {
  title: "Page not found",
  openGraph: shareOpenGraph("home"),
};

export default function NotFound() {
  return (
    <SiteShell>
      <h1>This line is not connected</h1>
      <p className="docs-lead">
        The link may be old, or the address may have a typing mistake. Start
        again from the home page, or find a setup guide in the docs.
      </p>
      <ul className="mt-8 flex flex-wrap items-center gap-x-7 gap-y-4">
        <li>
          <a
            href={`${NECH_WEBSITE_URL}/`}
            className="inline-flex h-11 items-center rounded-full bg-accent px-5 font-medium text-accent-ink no-underline hover:bg-accent-hover"
          >
            Go to the home page
          </a>
        </li>
        <li>
          <a href="/docs">Read the docs</a>
        </li>
      </ul>
      <UnpluggedCord />
    </SiteShell>
  );
}
