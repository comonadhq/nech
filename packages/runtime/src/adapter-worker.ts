import { Cause, Effect, Exit } from "effect";
import {
  authorizeWorkerAdapterDelivery,
  parseAdapterId,
  parseAdapterDeliveryId,
  parseWorkspaceId,
  type SecretCipher,
  type AdapterSecretPurpose,
  type AdapterId,
  type WorkspaceId,
} from "@nech/auth";
import {
  enqueueAdapterDeliveries,
  type AdapterDeliveryJob,
  type EnqueueAdapterDelivery,
} from "@nech/application";
import {
  claimAdapterDeliveryInTx,
  completeAdapterDeliveryInTx,
  createPgAdapterLookupStore,
  freezeAdapterEmailPayloadInTx,
  loadAdapterIntakeConfig,
  sweepDueAdapterDeliveriesInTx,
  withRlsTransaction,
  type RlsDb,
  type AdapterVerdict,
} from "@nech/db";
import {
  sendProviderRequest,
  type EgressFailure,
  type ProviderHttpRequest,
  type ProviderOrigin,
  type ProviderSendOptions,
  type PinnedHttpResponse,
} from "./egress";

export type ProviderSend = (
  origin: ProviderOrigin,
  request: ProviderHttpRequest,
  options?: ProviderSendOptions,
) => Promise<PinnedHttpResponse>;
export const sendAdapterRequest: ProviderSend = (origin, request, options) =>
  Effect.runPromise(sendProviderRequest(origin, request, options));
export async function openAdapterSecrets(
  db: RlsDb,
  cipher: SecretCipher,
  adapterId: AdapterId,
  kind: "email" | "telegram",
) {
  const rows = await loadAdapterIntakeConfig(db, adapterId, kind);
  const secrets = new Map<AdapterSecretPurpose, Buffer>();
  let emailReplyDomain: string | null = null;
  let unreadable = false;
  for (const row of rows) {
    emailReplyDomain = row.emailReplyDomain;
    const workspace = parseWorkspaceId(row.workspaceId);
    if (workspace.ok === false) throw Error("Invalid adapter workspace");
    const opened = cipher.openAdapter(row.envelope, {
      workspaceId: workspace.value,
      adapterId,
      purpose: row.purpose,
      secretId: row.secretId,
    });
    if (opened.ok) secrets.set(row.purpose, opened.value);
    else unreadable = true;
  }
  return { secrets, emailReplyDomain, unreadable };
}
type Decision = "a" | "d" | "c";
interface AdapterRenderers {
  buildResendEmailBody: (notice: {
    from: string;
    to: string;
    replyTo: string;
    subject: string;
    text: string;
  }) => string;
  buildSendMessageBody: (notice: {
    chatId: number;
    text: string;
    callbacks?: Record<Decision, string>;
  }) => string;
  replyTokenMac: (key: Uint8Array, id: string) => Uint8Array;
  callbackMac: (key: Uint8Array, id: string, decision: Decision) => Uint8Array;
  buildReplyAddress: (id: string, mac: Uint8Array, domain: string) => string;
  buildCallbackData: (
    decision: Decision,
    id: string,
    mac: Uint8Array,
  ) => string;
}
export interface AdapterWorkerOptions extends AdapterRenderers {
  jitter?: () => number;
  cipher: SecretCipher;
  enqueue: EnqueueAdapterDelivery;
  providerSend?: ProviderSend;
  resendOriginOverride?: string;
  telegramOriginOverride?: string;
  ca?: ProviderSendOptions["ca"];
}
export function adapterRetryDelay(
  attempt: number,
  jitter: () => number = Math.random,
) {
  return Math.max(
    15000,
    Math.min(
      900000,
      Math.round(15000 * 2 ** (attempt - 1) * (0.8 + 0.4 * jitter())),
    ),
  );
}
export function adapterProviderResult(
  response: PinnedHttpResponse,
  attempt: number,
  chatId: number | null,
  jitter?: () => number,
): AdapterVerdict {
  const status = response.status;
  let value: unknown;
  try {
    value = JSON.parse(response.body.toString());
  } catch {
    value = null;
  }
  const data = typeof value === "object" && value !== null ? value : {};
  if (status >= 200 && status < 300) {
    if (
      chatId === null &&
      "id" in data &&
      typeof data.id === "string" &&
      data.id.length > 0 &&
      data.id.length <= 200
    )
      return { verdict: "sent", messageId: data.id, status, chatId };
    if (
      chatId !== null &&
      "ok" in data &&
      data.ok === true &&
      "result" in data &&
      typeof data.result === "object" &&
      data.result !== null &&
      "message_id" in data.result &&
      typeof data.result.message_id === "number" &&
      Number.isSafeInteger(data.result.message_id) &&
      data.result.message_id > 0
    )
      return {
        verdict: "sent",
        messageId: String(data.result.message_id),
        status,
        chatId,
      };
  }
  if (
    status === 408 ||
    status === 429 ||
    status >= 500 ||
    (status === 409 &&
      chatId === null &&
      "name" in data &&
      data.name === "concurrent_idempotent_requests")
  )
    return {
      verdict: "transient",
      failure: status >= 500 ? "HTTP_5XX" : `HTTP_${status}`,
      status,
      delay: adapterRetryDelay(attempt, jitter),
    };
  return {
    verdict: "terminal",
    failure: status >= 400 ? "HTTP_4XX" : "HTTP_UNEXPECTED_STATUS",
    status,
  };
}
type Claim = Exclude<
  Awaited<ReturnType<typeof claimAdapterDeliveryInTx>>,
  { kind: "skipped" }
>;
function mapEgressFailure(
  failure: EgressFailure,
  attempt: number,
  jitter?: () => number,
): AdapterVerdict {
  const delay = adapterRetryDelay(attempt, jitter);
  switch (failure._tag) {
    case "ResponseBodyTooLarge":
      return {
        verdict: "terminal",
        failure: "RESPONSE_TOO_LARGE",
        status: null,
      };
    case "EgressDnsError":
      return {
        verdict: "transient",
        failure: "DNS_FAILURE",
        status: null,
        delay,
      };
    case "EgressTimeout":
      return { verdict: "transient", failure: "TIMEOUT", status: null, delay };
    case "DestinationRejected":
    case "RedirectRefused":
    case "EgressTransportError":
      return {
        verdict: "transient",
        failure: "TRANSPORT_ERROR",
        status: null,
        delay,
      };
    default: {
      const unreachable: never = failure;
      return unreachable;
    }
  }
}
export function renderAdapterApproval(
  approval: NonNullable<Claim["approval"]>,
  kind: Claim["kind"],
) {
  const heading = [
    "Action: " + approval.action,
    "Parameter Hash: " + approval.parameterHash,
    "Expiry: " + approval.expiresAt,
    "Consequences: ",
  ].join("\n");
  const separator = "\nReason: ";
  const full = heading + approval.consequences + separator + approval.reason;
  if (kind === "email" || Array.from(full).length <= 4096) return full;
  const budget = 4096 - Array.from(heading + separator).length;
  const consequences = Array.from(approval.consequences),
    reason = Array.from(approval.reason);
  const left = Math.min(
    consequences.length,
    Math.max(Math.floor(budget / 2), budget - reason.length),
  );
  const fit = (points: string[], limit: number) =>
    points.length <= limit
      ? points.join("")
      : points.slice(0, limit - 3).join("") + "...";
  return (
    heading + fit(consequences, left) + separator + fit(reason, budget - left)
  );
}
type FreezeEmailOutcome =
  | { outcome: "ok"; body: string }
  | { outcome: "stale" }
  | { outcome: "payload_too_large" }
  | { outcome: "forbidden" };
async function deliver(
  options: AdapterWorkerOptions,
  workspaceId: WorkspaceId,
  id: string,
  claim: Claim,
  freezeEmail: (body: string) => Promise<FreezeEmailOutcome>,
): Promise<AdapterVerdict | "stale"> {
  const parsedAdapter = parseAdapterId(claim.adapterId);
  if (parsedAdapter.ok === false)
    return { verdict: "terminal", failure: "TARGET_REVOKED", status: null };
  const requiredTokenPurpose: AdapterSecretPurpose =
    claim.kind === "email" ? "resend_api_key" : "telegram_bot_token";
  const secrets = new Map<AdapterSecretPurpose, Buffer>();
  let unreadable = false;
  for (const row of claim.envelopes) {
    const opened = options.cipher.openAdapter(row.envelope, {
      workspaceId,
      adapterId: parsedAdapter.value,
      purpose: row.purpose,
      secretId: row.secretId,
    });
    if (opened.ok) secrets.set(row.purpose, opened.value);
    else if (
      row.purpose === "reply_token_key" ||
      row.purpose === requiredTokenPurpose
    )
      unreadable = true;
  }
  const key = secrets.get("reply_token_key");
  const token = secrets.get(requiredTokenPurpose)?.toString();
  const needsReplyKey =
    claim.kind !== "email" || claim.frozenEmailBody === null;
  if (unreadable && ((needsReplyKey && key === undefined) || !token))
    return { verdict: "terminal", failure: "SECRET_UNREADABLE", status: null };
  if ((needsReplyKey && key === undefined) || !token)
    return { verdict: "terminal", failure: "MISSING_SECRET", status: null };
  const headers = {
    "Content-Type": "application/json",
    "Idempotency-Key": "adapter-delivery/" + id,
  };
  const approval = claim.approval;
  const message = approval
    ? renderAdapterApproval(approval, claim.kind)
    : claim.message;
  let request: ProviderHttpRequest;
  if (claim.kind === "email") {
    let body = claim.frozenEmailBody;
    if (body === null) {
      if (
        !claim.emailFrom ||
        !claim.emailReplyDomain ||
        !claim.email ||
        key === undefined
      )
        return { verdict: "terminal", failure: "TARGET_REVOKED", status: null };
      const draftBody = options.buildResendEmailBody({
        from: claim.emailFrom,
        to: claim.email,
        replyTo: options.buildReplyAddress(
          id,
          options.replyTokenMac(key, id),
          claim.emailReplyDomain,
        ),
        subject: claim.approval ? "Approval requested" : "New message",
        text: approval
          ? message + "\nReply with APPROVE, DECLINE or CLARIFY."
          : message,
      });
      const frozen = await freezeEmail(draftBody);
      switch (frozen.outcome) {
        case "ok":
          body = frozen.body;
          break;
        case "stale":
          return "stale";
        case "payload_too_large":
          return {
            verdict: "terminal",
            failure: "PAYLOAD_TOO_LARGE",
            status: null,
          };
        case "forbidden":
          return {
            verdict: "terminal",
            failure: "TARGET_REVOKED",
            status: null,
          };
        default: {
          const unreachable: never = frozen;
          return unreachable;
        }
      }
    }

    request = {
      method: "POST",
      path: "/emails",
      headers: { ...headers, Authorization: "Bearer " + token },
      body,
    };
  } else {
    if (claim.chatId === null || key === undefined)
      return { verdict: "terminal", failure: "TARGET_REVOKED", status: null };
    const button = (d: Decision) =>
      options.buildCallbackData(d, id, options.callbackMac(key, id, d));
    request = {
      method: "POST",
      path: "/bot" + token + "/sendMessage",
      headers,
      body: options.buildSendMessageBody({
        chatId: claim.chatId,
        text: message,
        ...(claim.approval
          ? { callbacks: { a: button("a"), d: button("d"), c: button("c") } }
          : {}),
      }),
    };
  }
  const origin: ProviderOrigin =
    claim.kind === "email"
      ? "https://api.resend.com"
      : "https://api.telegram.org";
  const originOverride =
    claim.kind === "email"
      ? options.resendOriginOverride
      : options.telegramOriginOverride;
  const sendOptions: ProviderSendOptions = {
    ca: options.ca,
    ...(originOverride ? { originOverride, allowLoopback: true } : {}),
  };
  if (options.providerSend !== undefined) {
    try {
      const response = await options.providerSend(origin, request, sendOptions);
      return adapterProviderResult(
        response,
        claim.attempt,
        claim.chatId,
        options.jitter,
      );
    } catch {
      return {
        verdict: "transient",
        failure: "TRANSPORT_ERROR",
        status: null,
        delay: adapterRetryDelay(claim.attempt, options.jitter),
      };
    }
  }
  const exit = await Effect.runPromiseExit(
    sendProviderRequest(origin, request, sendOptions),
  );
  if (Exit.isSuccess(exit))
    return adapterProviderResult(
      exit.value,
      claim.attempt,
      claim.chatId,
      options.jitter,
    );
  const failure = Cause.findErrorOption(exit.cause);
  if (failure._tag === "Some")
    return mapEgressFailure(failure.value, claim.attempt, options.jitter);
  return {
    verdict: "transient",
    failure: "TRANSPORT_ERROR",
    status: null,
    delay: adapterRetryDelay(claim.attempt, options.jitter),
  };
}
export function createAdapterDeliveryRuntime(
  db: RlsDb,
  options: AdapterWorkerOptions,
) {
  const lookup = createPgAdapterLookupStore(db);
  return {
    async runAdapterDelivery(job: AdapterDeliveryJob) {
      const workspace = parseWorkspaceId(job.workspaceId),
        id = parseAdapterDeliveryId(job.adapterDeliveryId);
      if (workspace.ok === false || id.ok === false)
        throw Error("Invalid adapter job");
      const actor = await authorizeWorkerAdapterDelivery(
        lookup,
        workspace.value,
        id.value,
      );
      if (actor.ok === false) throw Error("Adapter delivery unavailable");
      const started = new Date();
      const result = await withRlsTransaction(db, actor.value, async (tx) => ({
        ok: true,
        value: await claimAdapterDeliveryInTx(tx, id.value),
      }));
      if (result.ok === false) throw Error("Adapter claim failed");
      const claim = result.value;
      if (claim.kind === "skipped") return claim;
      const verdict = await deliver(
        options,
        workspace.value,
        id.value,
        claim,
        async (body) => {
          const frozen = await withRlsTransaction(
            db,
            actor.value,
            async (tx) => ({
              ok: true,
              value: await freezeAdapterEmailPayloadInTx(
                tx,
                id.value,
                claim.leaseToken,
                body,
              ),
            }),
          );
          if (frozen.ok === false) throw Error("Adapter payload freeze failed");
          if (
            frozen.value.outcome === "ok" &&
            typeof frozen.value.body === "string"
          )
            return { outcome: "ok", body: frozen.value.body };
          if (frozen.value.outcome === "payload_too_large")
            return { outcome: "payload_too_large" };
          if (frozen.value.outcome === "forbidden")
            return { outcome: "forbidden" };
          return { outcome: "stale" };
        },
      );
      if (verdict === "stale") return { outcome: "stale_lease", status: null };
      const completed = await withRlsTransaction(
        db,
        actor.value,
        async (tx) => ({
          ok: true,
          value: await completeAdapterDeliveryInTx(
            tx,
            id.value,
            claim.leaseToken,
            started,
            verdict,
          ),
        }),
      );
      if (completed.ok === false) throw Error("Adapter completion failed");
      return completed.value;
    },
    async sweepAdapterDeliveries() {
      const pageSize = 100;
      const deadline = Date.now() + 45000;
      const minute = Math.floor(Date.now() / 60000);
      let afterDueAt: string | null = null;
      let afterId: string | null = null;
      let queued = 0;
      while (Date.now() < deadline) {
        const due = await sweepDueAdapterDeliveriesInTx(db, {
          afterDueAt,
          afterId,
          limit: pageSize,
        });
        if (due.length === 0) break;
        await enqueueAdapterDeliveries(due, (job, trigger) =>
          options.enqueue(job, {
            ...trigger,
            idempotencyKey: trigger.idempotencyKey + ":sweep:" + minute,
          }),
        );
        queued += due.length;
        if (due.length < pageSize) break;
        const last = due.at(-1);
        if (!last) break;
        afterDueAt = last.dueAt;
        afterId = last.adapterDeliveryId;
      }
      return { queued };
    },
  };
}
