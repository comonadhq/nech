import { afterAll, expect, test } from "bun:test";
import { canActAsParticipant } from "@nech/contracts";
import postgres from "postgres";
import { ADMIN_URL } from "./test-env";

const CALLER = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const admin = postgres(ADMIN_URL, { max: 1, prepare: false });
afterAll(() => admin.end({ timeout: 5 }));

test("[control:access-rule-sql-equals-contract] the database and the pages use the same rule", async () => {
  const cases = (["owner", "admin", "member", "contact"] as const).flatMap(
    (role) =>
      (["human", "agent", "service", "external_contact"] as const).flatMap(
        (participantKind) =>
          [CALLER, OTHER, null].map((ownerParticipantId) => ({
            role,
            participantKind,
            ownerParticipantId,
          })),
      ),
  );
  const answers = await Promise.all(
    cases.map(async ({ role, participantKind, ownerParticipantId }) => {
      const [row] =
        await admin`select private.may_act_as_participant(${CALLER}::uuid, ${role}, ${participantKind}, ${ownerParticipantId}::uuid) as allowed`;
      return row?.allowed;
    }),
  );
  expect(answers).toEqual(
    cases.map(({ role, ...target }) =>
      canActAsParticipant({ participantId: CALLER, role }, target),
    ),
  );
  const [unknown] = await admin`select
    private.may_act_as_participant(null, 'owner', 'agent', null) as no_caller,
    private.may_act_as_participant(${CALLER}::uuid, null, 'service', null) as no_role,
    private.may_act_as_participant(${CALLER}::uuid, 'owner', null, ${CALLER}::uuid) as no_kind`;
  expect({ ...unknown }).toEqual({
    no_caller: false,
    no_role: false,
    no_kind: false,
  });
});

test("[control:access-functions-call-the-rule] each function that a person can call and that gives access calls the rule, except the known list", async () => {
  const rows = await admin<
    { readonly name: string; readonly calls_the_rule: boolean }[]
  >`
    select p.proname as name,
           p.prosrc like '%private.may_act_as_participant(%'
           or (p.prosrc like '%private.can_manage_sandbox(%' and
             pg_get_functiondef('private.can_manage_sandbox(uuid)'::regprocedure)
               like '%private.may_act_as_participant(%') as calls_the_rule
      from pg_proc p
     where p.pronamespace = 'private'::regnamespace
       and has_function_privilege('nech_tenant', p.oid, 'execute')
       and p.prosrc ~ '(insert into (private\\.(credentials|connection_secrets|oauth_authorization_codes)|public\\.connections)|update (public\\.(connections|deliveries)|private\\.(credentials|connection_secrets))|private\\.(release_held_wake|end_access_of_contact)\\()'
     order by p.proname`;
  const names = (callsTheRule: boolean) =>
    rows
      .filter((row) => row.calls_the_rule === callsTheRule)
      .map((row) => row.name);
  expect({ rule: names(true), otherRule: names(false) }).toEqual({
    rule: [
      "create_connection_in_tx",
      "create_sandbox_token",
      "issue_credential_in_tx",
      "issue_oauth_authorization_code_in_tx",
      "redrive_deliveries_in_tx",
      "revoke_sandbox_token",
      "rotate_credential_in_tx",
      "set_connection_payload_mode_in_tx",
      "set_connection_secret_in_tx",
      "update_connection_destination_in_tx",
      "update_connection_provider_in_tx",
    ],
    otherRule: [
      "release_held_wake_admin_in_tx",
      "reseal_connection_secret_in_tx",
      "revoke_agent_participant_in_tx",
      "revoke_connection_in_tx",
      "revoke_connection_secret_in_tx",
      "revoke_contact_in_tx",
      "revoke_credential_in_tx",
      "revoke_oauth_family_for_credential_in_tx",
      "rotate_contact_credential_in_tx",
      "set_contact_webhook_in_tx",
    ],
  });
});
