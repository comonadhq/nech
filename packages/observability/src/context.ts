export interface TraceContext {
  traceId: string;
  spanId: string;
  flags: string;
}

export function parseTraceparent(
  value: string | null,
): TraceContext | undefined {
  const match = /^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/.exec(
    value ?? "",
  );
  const [, traceId, spanId, flags] = match ?? [];
  if (
    !traceId ||
    !spanId ||
    !flags ||
    /^0+$/.test(traceId) ||
    /^0+$/.test(spanId)
  )
    return undefined;
  return { traceId, spanId, flags };
}

export function formatTraceparent(ctx: TraceContext) {
  return `00-${ctx.traceId}-${ctx.spanId}-${ctx.flags}`;
}

export function requestContextFromHeaders(
  headers: Headers,
  random: () => string = () => crypto.randomUUID(),
) {
  const supplied = headers.get("x-request-id") ?? "";
  const requestId = /^[A-Za-z0-9._-]{8,128}$/.test(supplied)
    ? supplied
    : random();
  const trace = parseTraceparent(headers.get("traceparent")) ?? {
    traceId: random().replaceAll("-", ""),
    spanId: random().replaceAll("-", "").slice(-16),
    flags: "00",
  };
  return { requestId, ...trace };
}
