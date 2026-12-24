import { expect, spyOn, test } from "bun:test";
import { NextRequest } from "next/server";
import { POST } from "../src/app/api/invites/redeem/route";
import * as api from "../src/lib/api-client";
import {
  computePendingInviteFingerprint,
  PENDING_INVITE_COOKIE_NAME,
} from "../src/lib/invite-cookie";
import { getCanonicalWebOrigin } from "../src/lib/origin";
import * as auth from "../src/lib/supabase-server";

const TOKEN = "stored-invite-token";
const origin = getCanonicalWebOrigin();

async function joinWithApiAnswer(status: number) {
  const session = spyOn(auth, "getAccessToken").mockResolvedValue({
    authenticated: true,
    userId: crypto.randomUUID(),
    accessToken: "local",
    email: "guest@nech.test",
  });
  const redeem = spyOn(api, "redeemWorkspaceInvite").mockResolvedValue({
    ok: false,
    status,
    code: "STORAGE_UNAVAILABLE",
    message: "refused",
  });
  try {
    const response = await POST(
      new NextRequest(`${origin}/api/invites/redeem`, {
        method: "POST",
        headers: {
          origin,
          cookie: `${PENDING_INVITE_COOKIE_NAME}=${TOKEN}`,
        },
        body: JSON.stringify({
          pendingFingerprint: computePendingInviteFingerprint(TOKEN),
        }),
      }),
    );
    expect(redeem).toHaveBeenCalledTimes(1);
    return {
      status: response.status,
      isInviteDeleted:
        response.cookies.get(PENDING_INVITE_COOKIE_NAME)?.value === "",
    };
  } finally {
    session.mockRestore();
    redeem.mockRestore();
  }
}

test("[control:invite-kept-for-retry] the browser keeps its invite after an answer that can change, and loses it after a final one", async () => {
  for (const status of [402, 429, 503])
    expect(await joinWithApiAnswer(status)).toEqual({
      status,
      isInviteDeleted: false,
    });
  for (const status of [403, 404, 409])
    expect(await joinWithApiAnswer(status)).toEqual({
      status,
      isInviteDeleted: true,
    });
});

test("[control:invite-token-stays-secret] the name that the page gets for its invite does not contain the token", () => {
  expect(computePendingInviteFingerprint(TOKEN)).not.toContain(TOKEN);
  expect(computePendingInviteFingerprint(TOKEN)).not.toBe(
    computePendingInviteFingerprint(`${TOKEN}-2`),
  );
});
