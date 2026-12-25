export const PROXY_TIME_HEADER = "x-nech-proxy-time";

const PROXY_TIME = /^(\d{1,6}\.\d);(\d{13})$/u;
const API_PART = /^(?:total|processor|database);dur=\d+\.\d(?:;desc="\d+")?$/u;

export const proxyTimeSince = (startedAt: number): string =>
  `${(performance.now() - startedAt).toFixed(1)};${Date.now()}`;

export interface ServerTiming {
  readonly time: <T>(
    name: string,
    run: (onAnswer: (headers: Headers) => void) => Promise<T>,
  ) => Promise<T>;
  readonly header: () => string;
}

export function startServerTiming(request: Headers): ServerTiming {
  const startedAt = performance.now();
  const parts: string[] = [];
  const add = (name: string, ms: number) => {
    parts.push(`${name};dur=${ms.toFixed(1)}`);
  };

  const [, spent, endedAt] =
    PROXY_TIME.exec(request.get(PROXY_TIME_HEADER) ?? "") ?? [];
  if (spent !== undefined && endedAt !== undefined) {
    add("proxy", Number(spent));
    add("start", Math.max(0, Date.now() - Number(endedAt)));
  }

  return {
    async time(name, run) {
      const from = performance.now();
      const value = await run((answer) => {
        add(`${name}-answer`, performance.now() - from);
        for (const part of (answer.get("server-timing") ?? "").split(", "))
          if (API_PART.test(part)) parts.push(`${name}-${part}`);
      });
      add(name, performance.now() - from);
      return value;
    },
    header() {
      add("total", performance.now() - startedAt);
      return parts.join(", ");
    },
  };
}
