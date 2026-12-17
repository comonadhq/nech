export type ObservabilityTransport = (request: {
  url: string;
  method: "POST";
  headers: Readonly<Record<string, string>>;
  body: string | Uint8Array;
}) => Promise<{ status: number }>;

export function createOtlpExporter(options: {
  endpoint: string;
  headers: Readonly<Record<string, string>>;
  transport: ObservabilityTransport;
}) {
  async function send(path: string, payload: unknown) {
    const status = (
      await options.transport({
        url: options.endpoint.replace(/\/$/, "") + path,
        method: "POST",
        headers: { ...options.headers, "content-type": "application/json" },
        body: JSON.stringify(payload),
      })
    ).status;
    if (status < 200 || status >= 300) throw new Error(`OTLP HTTP ${status}`);
  }
  return {
    exportSpans: (resourceSpans: readonly unknown[]) =>
      send("/v1/traces", { resourceSpans }),
    exportMetrics: (resourceMetrics: readonly unknown[]) =>
      send("/v1/metrics", { resourceMetrics }),
  };
}
