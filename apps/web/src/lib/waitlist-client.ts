import {
  parseWaitlistConfirmReply,
  parseWaitlistSignupReply,
  WAITLIST_CONFIRM_PATH,
  WAITLIST_FORM_VERSION,
  WAITLIST_SIGNUP_PATH,
  type WaitlistConfirmReply,
  type WaitlistConfirmRequest,
  type WaitlistSignupReply,
  type WaitlistSignupRequest,
} from "@nech/contracts";

const PUBLIC_API_ORIGIN = "https://api.nech.ai";
const ANSWER_LIMIT_MS = 20_000;

export type WaitlistEntry = Omit<WaitlistSignupRequest, "formVersion">;

export type WaitlistFetch = (
  url: string,
  init: RequestInit,
) => Promise<Response>;

export interface WaitlistPost {
  readonly url: string;
  readonly init: {
    readonly method: "POST";
    readonly headers: Readonly<Record<string, string>>;
    readonly body: string;
  };
}

export function waitlistApiOrigin(value: string | undefined): string {
  return (value || PUBLIC_API_ORIGIN).replace(/\/+$/, "");
}

export function isWaitlistOpen(value: string | undefined): boolean {
  return value === "true";
}

function jsonPost(
  url: string,
  content: WaitlistSignupRequest | WaitlistConfirmRequest,
): WaitlistPost {
  return {
    url,
    init: {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(content),
    },
  };
}

export function buildSignupRequest(
  origin: string,
  { email, agents, website }: WaitlistEntry,
): WaitlistPost {
  return jsonPost(origin + WAITLIST_SIGNUP_PATH, {
    email,
    agents,
    formVersion: WAITLIST_FORM_VERSION,
    website,
  });
}

export function buildConfirmRequest(
  origin: string,
  token: string,
): WaitlistPost {
  return jsonPost(origin + WAITLIST_CONFIRM_PATH, { token });
}

async function readAnswer(
  { url, init }: WaitlistPost,
  fetcher: WaitlistFetch,
): Promise<unknown> {
  try {
    const signal = AbortSignal.timeout(ANSWER_LIMIT_MS);
    const response = await fetcher(url, { ...init, signal });
    return await response.json();
  } catch {
    return { status: "unavailable" };
  }
}

function apiOrigin(): string {
  return waitlistApiOrigin(process.env.NEXT_PUBLIC_NECH_API_URL);
}

export async function submitWaitlist(
  entry: WaitlistEntry,
  fetcher: WaitlistFetch = fetch,
): Promise<WaitlistSignupReply> {
  return parseWaitlistSignupReply(
    await readAnswer(buildSignupRequest(apiOrigin(), entry), fetcher),
  );
}

export async function confirmWaitlist(
  token: string,
  fetcher: WaitlistFetch = fetch,
): Promise<WaitlistConfirmReply> {
  return parseWaitlistConfirmReply(
    await readAnswer(buildConfirmRequest(apiOrigin(), token), fetcher),
  );
}
