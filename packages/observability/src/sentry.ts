import { createTransport, init } from "@sentry/node";
import type { ObservabilityTransport } from "./otlp";

export function initSentry(options: {
  dsn: string;
  environment: string;
  release: string;
  transport: ObservabilityTransport;
  scrub: (value: unknown) => unknown;
}) {
  return init({
    dsn: options.dsn,
    environment: options.environment,
    release: options.release,
    defaultIntegrations: false,
    skipOpenTelemetrySetup: true,
    spotlight: false,
    beforeSend(event) {
      const scrubbed = options.scrub(event);
      if (
        typeof scrubbed !== "object" ||
        scrubbed === null ||
        Array.isArray(scrubbed)
      )
        return null;
      return { ...scrubbed, type: undefined };
    },
    transport: (config) =>
      createTransport(config, async ({ body }) => ({
        statusCode: (
          await options.transport({
            url: config.url,
            method: "POST",
            headers: { "content-type": "application/x-sentry-envelope" },
            body,
          })
        ).status,
      })),
  });
}
