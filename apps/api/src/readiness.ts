import type { Result } from "@nech/auth";

export function createDrainState() {
  return {
    draining: false,
    inFlight: new Set<symbol>(),
    idle: Promise.withResolvers<void>(),
  };
}
type DrainState = ReturnType<typeof createDrainState>;
export function admitRequest(state: DrainState) {
  if (state.draining) return undefined;
  const id = Symbol();
  state.inFlight.add(id);
  return { id, state };
}
export function finishRequest({
  id,
  state,
}: NonNullable<ReturnType<typeof admitRequest>>) {
  if (state.inFlight.delete(id) && state.draining && !state.inFlight.size)
    state.idle.resolve();
}
export async function startDrain(state: DrainState, timeoutMs: number) {
  state.draining = true;
  if (!state.inFlight.size) return;
  const deadline = Promise.withResolvers<void>();
  const timer = setTimeout(deadline.resolve, timeoutMs);
  try {
    await Promise.race([state.idle.promise, deadline.promise]);
  } finally {
    clearTimeout(timer);
  }
}
export interface ReadinessProbes {
  db: () => Promise<boolean>;
  realtime: () => boolean;
  storage: () => Promise<boolean>;
  pictures: () => Promise<boolean>;
}
export function cachedStorageProbe(
  probe: ReadinessProbes["storage"],
  now = Date.now,
) {
  let expires = 0;
  let cached: Promise<boolean> | undefined;
  return () => {
    if (!cached || now() >= expires) {
      expires = Number.POSITIVE_INFINITY;
      cached = Promise.resolve()
        .then(probe)
        .catch(() => false)
        .finally(() => {
          expires = now() + 10000;
        });
    }
    return cached;
  };
}
export function firstPictureProbe(
  draw: () => Promise<Result<null, string>>,
  tellWhyNot: (reason: string) => void,
  now = Date.now,
): ReadinessProbes["pictures"] {
  let isDrawn = false;
  const told = new Set<string>();
  const drawAgain = cachedStorageProbe(async () => {
    const drawn = await draw().catch(() => ({
      ok: false as const,
      error: "The picture process could not start.",
    }));
    isDrawn = drawn.ok;
    if (!drawn.ok && !told.has(drawn.error)) {
      told.add(drawn.error);
      tellWhyNot(drawn.error);
    }
    return drawn.ok;
  }, now);
  return async () => isDrawn || drawAgain();
}
export function healthResponse() {
  return Response.json(
    { ok: true },
    { headers: { "cache-control": "no-store", "X-Robots-Tag": "noindex" } },
  );
}
export async function evaluateReadiness(
  probes: ReadinessProbes,
  state: DrainState,
) {
  const [db, realtime, storage, pictures] = await Promise.all(
    [probes.db, probes.realtime, probes.storage, probes.pictures].map((probe) =>
      Promise.resolve()
        .then(probe)
        .catch(() => false),
    ),
  );
  const { draining } = state;
  const ok = Boolean(db && realtime && storage && pictures && !draining);
  return Response.json(
    { ok, checks: { db, realtime, storage, pictures, draining } },
    {
      status: ok ? 200 : 503,
      headers: { "cache-control": "no-store", "X-Robots-Tag": "noindex" },
    },
  );
}
