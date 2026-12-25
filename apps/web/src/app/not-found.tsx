import { NECH_WEBSITE_URL, shareOpenGraph } from "@nech/contracts";
import { PageFrame } from "../components/page-frame/page-frame";
import { UnpluggedCord } from "../components/page-frame/unplugged-cord";

export const metadata = {
  title: "Page not found",
  openGraph: shareOpenGraph("home"),
};

export default function NotFound() {
  return (
    <PageFrame
      crumbs={[]}
      title="This line is not connected"
      titleStep="display"
      lead="The link may be old, or the address may have a typing mistake. Start again from the home page, or find a setup guide in the docs."
      facts={[]}
      contents={[]}
      closing={false}
    >
      <ul className="flex flex-wrap items-center gap-x-7 gap-y-4">
        <li>
          <a
            href={`${NECH_WEBSITE_URL}/`}
            className="inline-flex h-11 items-center rounded-full bg-accent px-5 font-medium text-accent-ink no-underline hover:bg-accent-hover"
          >
            Go to the home page
          </a>
        </li>
        <li>
          <a href="/docs" className="inline-flex h-11 items-center">
            Read the docs
          </a>
        </li>
      </ul>
      <UnpluggedCord />
    </PageFrame>
  );
}
