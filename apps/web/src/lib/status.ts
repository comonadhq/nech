interface StatusOrigin {
  readonly name: string;
  readonly url: string;
}

export function parseStatusOrigins(
  raw: string | undefined,
): readonly StatusOrigin[] {
  if (!raw) return [];
  try {
    const entries: unknown = JSON.parse(raw);
    if (!Array.isArray(entries)) return [];
    const origins: StatusOrigin[] = [];
    const rows: readonly unknown[] = entries;
    for (const entry of rows) {
      if (
        typeof entry !== "object" ||
        entry === null ||
        Object.keys(entry).length !== 2 ||
        !("name" in entry) ||
        typeof entry.name !== "string" ||
        !/^[A-Za-z0-9]+(?:[ -][A-Za-z0-9]+)*$/.test(entry.name) ||
        !("url" in entry) ||
        typeof entry.url !== "string"
      )
        return [];
      const url = new URL(entry.url);
      const allowedPath =
        url.pathname === "/" ||
        url.pathname === "/ready" ||
        url.pathname === "/api/ready";
      if (
        !["https:", "http:"].includes(url.protocol) ||
        url.username !== "" ||
        url.password !== "" ||
        url.search !== "" ||
        url.hash !== "" ||
        !allowedPath ||
        origins.some((o) => o.name === entry.name)
      )
        return [];
      origins.push({
        name: entry.name,
        url: url.pathname === "/" ? url.origin : url.origin + url.pathname,
      });
    }
    return origins;
  } catch {
    return [];
  }
}

export async function probeStatus(
  origin: StatusOrigin,
  request: (
    url: string,
    init: RequestInit & { signal: AbortSignal },
  ) => Promise<Response> = fetch,
): Promise<{
  name: string;
  status: "operational" | "degraded" | "unavailable";
}> {
  const { name } = origin;
  try {
    const parsed = new URL(origin.url);
    const probeUrl =
      parsed.pathname === "/" ? parsed.origin + "/ready" : parsed.href;
    const response = await request(probeUrl, {
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(2000),
    });
    if (response.status !== 200) {
      await response.body?.cancel();
      return {
        name,
        status: response.status === 503 ? "degraded" : "unavailable",
      };
    }
    const body: unknown = await response.json();
    if (
      typeof body === "object" &&
      body !== null &&
      "ok" in body &&
      typeof body.ok === "boolean"
    ) {
      return { name, status: body.ok ? "operational" : "degraded" };
    }
  } catch {
    return { name, status: "unavailable" };
  }
  return { name, status: "unavailable" };
}
