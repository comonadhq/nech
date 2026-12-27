import { cookies } from "next/headers";
import type * as React from "react";
import { getAccessToken } from "../lib/supabase-server";
import {
  readSessionId,
  readTextKey,
  textKeyCookieName,
  textSignOutCookieName,
} from "../lib/text-key";
import { TabPerson } from "./tab-person";

export async function SignedInPerson(): Promise<React.JSX.Element | null> {
  const session = await getAccessToken();
  if (!session.authenticated) return null;
  const jar = await cookies();
  const textKey = readTextKey({
    cookie: jar.get(textKeyCookieName())?.value,
    signedOut: jar.get(textSignOutCookieName())?.value,
    personId: session.userId,
    sessionId: readSessionId(session.accessToken),
    nowMs: Date.now(),
  });
  return <TabPerson personId={session.userId} textKey={textKey} />;
}
