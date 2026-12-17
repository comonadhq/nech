export type ObservabilityTransport = (request: {
  url: string;
  method: "POST";
  headers: Readonly<Record<string, string>>;
  body: string | Uint8Array;
}) => Promise<{ status: number }>;

export type OtlpAttributeValue =
  | { readonly stringValue: string }
  | { readonly intValue: number | string }
  | { readonly boolValue: boolean };

export interface OtlpAttribute {
  readonly key: string;
  readonly value: OtlpAttributeValue;
}

export interface OtlpSpan {
  readonly traceId: string;
  readonly spanId: string;
  readonly parentSpanId?: string | undefined;
  readonly name: string;
  readonly startTimeUnixNano: string;
  readonly endTimeUnixNano: string;
  readonly attributes?: readonly OtlpAttribute[];
}

export interface OtlpResourceSpan {
  readonly resource: { readonly attributes: readonly OtlpAttribute[] };
  readonly scopeSpans: readonly { readonly spans: readonly OtlpSpan[] }[];
}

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
    exportSpans: (resourceSpans: readonly OtlpResourceSpan[]) =>
      send("/v1/traces", { resourceSpans }),
    exportMetrics: (resourceMetrics: readonly unknown[]) =>
      send("/v1/metrics", { resourceMetrics }),
  };
}
