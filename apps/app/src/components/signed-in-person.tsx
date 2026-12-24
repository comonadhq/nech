import type * as React from "react";
import { getAccessToken } from "../lib/supabase-server";
import { TabPerson } from "./tab-person";

export async function SignedInPerson(): Promise<React.JSX.Element | null> {
  const session = await getAccessToken();
  return session.authenticated ? <TabPerson personId={session.userId} /> : null;
}
