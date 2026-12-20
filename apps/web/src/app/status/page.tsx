import { Badge } from "@nech/ui";
import { parseStatusOrigins, probeStatus } from "../../lib/status";

export const metadata = { title: "System status" };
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
        <p>Component status is unavailable.</p>
      ) : (
        <dl className="divide-y divide-edge">
          {components.map(({ name, status }) => (
            <div
              key={name}
              className="flex flex-wrap items-center justify-between gap-2 py-4"
            >
              <dt className="min-w-0 break-words">{name}</dt>
              <dd>
                <Badge tone={status === "operational" ? "success" : "neutral"}>
                  {status}
                </Badge>
              </dd>
            </div>
          ))}
        </dl>
      )}
    </>
  );
}
