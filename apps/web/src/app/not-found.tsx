import { SiteShell } from "../components/site-header";

export const metadata = { title: "Page not found" };

export default function NotFound() {
  return (
    <SiteShell>
      <h1>This page is not here</h1>
      <p>
        The link may be old, or the address may have a typing mistake. Start
        again from the home page, or find a setup guide in the docs.
      </p>
      <ul className="flex flex-wrap gap-x-6 gap-y-3">
        <li>
          <a href="/">Go to the home page</a>
        </li>
        <li>
          <a href="/docs">Read the docs</a>
        </li>
      </ul>
    </SiteShell>
  );
}
