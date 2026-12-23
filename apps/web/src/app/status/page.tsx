import { shareOpenGraph } from "@nech/contracts";
import type { Metadata } from "next";
import { parseStatusOrigins, probeStatus } from "../../lib/status";

export const metadata: Metadata = {
  title: "System status",
  description:
    "Read the live readiness of each Nech service, including the API, without signing in.",
  alternates: { canonical: "/status" },
  openGraph: { ...shareOpenGraph("home"), url: "/status" },
};
export const dynamic = "force-dynamic";

export default async function StatusPage() {
  const origins = parseStatusOrigins(process.env.NECH_STATUS_ORIGINS);
  const components = await Promise.all(
    origins.map((origin) => probeStatus(origin)),
  );
  return (
    <>
      <h1>System status</h1>
      {components.length === 0 ? (
        <p className="docs-lead">Component status is unavailable.</p>
      ) : (
        <dl className="marketing-bakelite docs-lamps">
          {components.map(({ name, status }) => (
            <div key={name} className="docs-lamp-row">
              <dt className="min-w-0 font-medium wrap-anywhere">{name}</dt>
              <dd className="flex items-center gap-3">
                <span
                  aria-hidden="true"
                  className="docs-lamp"
                  data-lit={status === "operational"}
                />
                <span className="inline-block first-letter:uppercase">
                  {status}
                </span>
              </dd>
            </div>
          ))}
        </dl>
      )}
    </>
  );
}
