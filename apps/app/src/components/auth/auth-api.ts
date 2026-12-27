import { sanitizeReturnUrl } from "../../lib/return-url";
import {
  isRecord,
  readApiError,
  readApiErrorDto,
  readJsonSafe,
} from "../../lib/shared";
import { fetchWorkspaceApi } from "../../lib/workspace-fetch";

export type AuthRedirectOutcome =
  | { readonly kind: "redirect"; readonly url: string }
  | { readonly kind: "error"; readonly message: string };

export async function startGoogleAuth(
  nextPath: string,
): Promise<AuthRedirectOutcome> {
  try {
    const response = await fetch("/api/auth/google", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({ next: nextPath }),
    });
    const payload = await readJsonSafe(response);
    if (!response.ok) {
      return {
        kind: "error",
        message: readApiError(payload, "Unable to start Google sign-in."),
      };
    }
    if (
      !isRecord(payload) ||
      typeof payload.authorizeUrl !== "string" ||
      !/^https?:\/\//i.test(payload.authorizeUrl)
    ) {
      return { kind: "error", message: "Unable to start Google sign-in." };
    }
    return { kind: "redirect", url: payload.authorizeUrl };
  } catch {
    return {
      kind: "error",
      message: "Network error while contacting authentication service.",
    };
  }
}

export async function submitEmailAuth(input: {
  readonly mode: "signin" | "signup";
  readonly email: string;
  readonly password: string;
  readonly nextPath: string;
}): Promise<AuthRedirectOutcome> {
  try {
    const endpoint =
      input.mode === "signin" ? "/api/auth/login" : "/api/auth/signup";
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({
        email: input.email.trim(),
        password: input.password,
        next: input.nextPath,
      }),
    });
    const payload = await readJsonSafe(response);
    if (!response.ok) {
      return {
        kind: "error",
        message: readApiError(
          payload,
          input.mode === "signin"
            ? "Unable to sign in. Check your credentials."
            : "Unable to create account.",
        ),
      };
    }
    const redirectTo = sanitizeReturnUrl(
      isRecord(payload) && typeof payload.redirectTo === "string"
        ? payload.redirectTo
        : undefined,
    );
    return { kind: "redirect", url: redirectTo };
  } catch {
    return {
      kind: "error",
      message: "Network error while contacting authentication service.",
    };
  }
}

const SIGN_OUT_TIMEOUT_MS = 15_000;

export const NOT_SIGNED_OUT = {
  refused: {
    title: "You are still signed in",
    text: "Nech did not end the session. Try again in a minute.",
  },
  unknown: {
    title: "Nech does not know if you are signed out",
    text: "No answer came. Check your connection, and try again before you leave this computer.",
  },
} as const;

export type SignOutOutcome = "out" | "refused" | "unknown";

export async function submitSignOut(): Promise<SignOutOutcome> {
  try {
    const response = await fetch("/api/auth/logout", {
      method: "POST",
      signal: AbortSignal.timeout(SIGN_OUT_TIMEOUT_MS),
    });
    if (
      response.ok ||
      readApiErrorDto(await readJsonSafe(response))?.code ===
        "STORAGE_UNAVAILABLE"
    )
      return "out";
    return response.status < 500 ? "refused" : "unknown";
  } catch {
    return "unknown";
  }
}

export async function repeatSignOut(): Promise<void> {
  try {
    await fetch("/api/auth/logout", { method: "POST", keepalive: true });
  } catch {
    return;
  }
}

export type CreateWorkspaceOutcome =
  | { readonly kind: "created"; readonly slug: string }
  | { readonly kind: "unauthenticated" }
  | { readonly kind: "error"; readonly message: string };

export async function createWorkspaceRequest(input: {
  readonly slug: string;
  readonly name: string;
  readonly displayName: string;
  readonly idempotencyKey: string;
}): Promise<CreateWorkspaceOutcome> {
  try {
    const response = await fetchWorkspaceApi("/api/workspaces", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({
        slug: input.slug,
        name: input.name,
        ...(input.displayName !== "" ? { displayName: input.displayName } : {}),
        idempotencyKey: input.idempotencyKey,
      }),
    });
    if (response.status === 401) {
      return { kind: "unauthenticated" };
    }
    const payload = await readJsonSafe(response);
    if (!response.ok) {
      return {
        kind: "error",
        message: readApiError(
          payload,
          "Unable to create workspace. Check the slug.",
        ),
      };
    }
    const createdSlug =
      isRecord(payload) && typeof payload.workspaceSlug === "string"
        ? payload.workspaceSlug
        : input.slug;
    return { kind: "created", slug: createdSlug };
  } catch {
    return {
      kind: "error",
      message:
        "Network error while creating workspace. Submit again to retry safely.",
    };
  }
}

export async function submitPendingInvite(
  rawToken: string,
  mode: "signin" | "signup",
): Promise<AuthRedirectOutcome> {
  try {
    const response = await fetch("/api/invites/pending", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({ token: rawToken, mode }),
    });
    const payload = await readJsonSafe(response);
    if (!response.ok) {
      return {
        kind: "error",
        message: readApiError(
          payload,
          "Unable to prepare sign-in continuation.",
        ),
      };
    }
    const target =
      isRecord(payload) && typeof payload.redirectTo === "string"
        ? payload.redirectTo
        : "/login?next=%2Finvite%2Fcontinue";
    return { kind: "redirect", url: target };
  } catch {
    return {
      kind: "error",
      message: "Network error while preparing sign-in.",
    };
  }
}

export type RedeemInviteOutcome =
  | { readonly kind: "joined"; readonly slug: string }
  | { readonly kind: "unauthenticated" }
  | { readonly kind: "already-member"; readonly message: string }
  | { readonly kind: "refused"; readonly message: string }
  | { readonly kind: "error"; readonly message: string };

const FINAL_REFUSAL_STATUSES: readonly number[] = [403, 404, 409, 428];

export async function redeemWorkspaceInvite(input: {
  readonly rawToken?: string;
  readonly pendingFingerprint?: string;
  readonly displayName: string;
  readonly fallbackSlug: string;
}): Promise<RedeemInviteOutcome> {
  try {
    const trimmedName = input.displayName.trim();
    const response = await fetchWorkspaceApi("/api/invites/redeem", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({
        ...(input.rawToken !== undefined ? { token: input.rawToken } : {}),
        ...(input.pendingFingerprint !== undefined
          ? { pendingFingerprint: input.pendingFingerprint }
          : {}),
        ...(trimmedName !== "" ? { displayName: trimmedName } : {}),
      }),
    });
    if (response.status === 401) {
      return { kind: "unauthenticated" };
    }
    const payload = await readJsonSafe(response);
    if (!response.ok) {
      const message = readApiError(
        payload,
        "Unable to redeem this workspace invite.",
      );
      const isApiConflict =
        response.status === 409 && readApiErrorDto(payload) !== null;
      if (isApiConflict) {
        return { kind: "already-member", message };
      }
      const isFinal = FINAL_REFUSAL_STATUSES.includes(response.status);
      return { kind: isFinal ? "refused" : "error", message };
    }
    const slug =
      isRecord(payload) && typeof payload.workspaceSlug === "string"
        ? payload.workspaceSlug
        : input.fallbackSlug;
    return { kind: "joined", slug };
  } catch {
    return { kind: "error", message: "Network error while joining workspace." };
  }
}
