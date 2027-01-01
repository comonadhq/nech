import { randomUUID } from "node:crypto";
import {
  authenticateHumanJwt,
  authenticateBearerToken,
  hashBearerToken,
  parseConversationId,
  parseParticipantId,
  parseWorkspaceId,
  parseMessageId,
  parseConnectionId,
  parseConnectionSecretId,
  type Result,
  type ParticipantPrincipal,
  type MessageId,
  type ConversationId,
} from "@nech/auth";
import {
  createPgCredentialLookupStore,
  createRlsDb,
  withRlsTransaction,
  createInvitationInTx,
  redeemInvitation,
  parseRealtimeNotification,
  setContactWebhookInTx,
  type AgentConnectFailure,
  type CreateInvitationRecord,
  type RlsTx,
} from "@nech/db";
import { CONTACT_SCOPES } from "@nech/domain";
import {
  ADMIN_URL,
  REPO_ROOT,
  RUNTIME_URL,
  WORKER_RUNTIME_URL,
  createTestHumanJwtVerifier,
  signHumanTestJwt,
} from "./test-env";

import { test, expect } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import postgres from "postgres";
import {
  mcpEventSubscriptions,
  mcpEventDeliveries,
} from "../src/schema/mcp-events";
import { credentials } from "../src/schema/credentials";
import { publicSchema } from "../src/schema/workspaces";
import { getTableConfig } from "drizzle-orm/pg-core";

test("[control:b17-schema-counts] [control:b23-sql-counts] the additive migration and the live role and table inventory agree", async () => {
  const admin = postgres(ADMIN_URL, { prepare: false });
  try {
    const [counts] = await admin`select
(select count(*)::int from pg_class where relkind='r' and relnamespace in ('public'::regnamespace,'private'::regnamespace) and relrowsecurity and relforcerowsecurity) as tables,
(select count(*)::int from pg_roles where rolname like 'nech\\_%' and not rolsuper and not rolbypassrls and not rolinherit) as roles,
(select count(distinct proowner)::int from pg_proc where pronamespace='private'::regnamespace and prosecdef) as owners,
(select count(*)::int from supabase_migrations.schema_migrations) as migrations`;
    expect(counts).toEqual({
      tables: 84,
      roles: 25,
      owners: 21,
      migrations: 89,
    });
    for (const table of [
      credentials,
      mcpEventSubscriptions,
      mcpEventDeliveries,
    ]) {
      const { schema, name, columns } = getTableConfig(table);
      expect(schema).toBe("private");
      const live = await admin<
        { column_name: string; is_nullable: string }[]
      >`select column_name,is_nullable from information_schema.columns where table_schema='private' and table_name=${name} order by column_name`;
      expect(live.map((c) => [c.column_name, c.is_nullable === "NO"])).toEqual(
        columns.map((c) => [c.name, c.notNull]).sort(),
      );
    }
    expect(Object.keys(publicSchema)).toHaveLength(52);
    const actions = Object.fromEntries(
      getTableConfig(publicSchema.invitations).foreignKeys.map((key) => [
        key.getName(),
        key.onDelete,
      ]),
    );
    const [foreignKeys] =
      await admin`select jsonb_object_agg(conname,case confdeltype when 'c' then 'cascade' when 'r' then 'restrict' end) as actions from pg_constraint where conrelid='public.invitations'::regclass and contype='f'`;
    expect(actions).toEqual(foreignKeys?.actions);
    const root = join(REPO_ROOT, "packages/supabase/supabase");
    for (const [step, suffix] of [
      ["000100", ""],
      ["000200", "_validate"],
    ] as const) {
      const syncName = "channel_sync" + suffix + ".sql";
      expect(readFileSync(join(root, "schemas/99zzj_" + syncName))).toEqual(
        readFileSync(join(root, "migrations/20270210" + step + "_" + syncName)),
      );
      const name = "channel_group_paths" + suffix + ".sql";
      expect(readFileSync(join(root, "schemas/99zzi_" + name))).toEqual(
        readFileSync(join(root, "migrations/20270209" + step + "_" + name)),
      );
    }
    expect(
      readFileSync(join(root, "schemas/96_governance_and_approvals.sql")),
    ).toEqual(
      readFileSync(
        join(
          root,
          "migrations/20261217000100_b19_governance_and_approvals.sql",
        ),
      ),
    );
    expect(
      readdirSync(join(root, "migrations")).filter((name) =>
        name.endsWith(".sql"),
      ),
    ).toHaveLength(89);
    expect(
      readFileSync(join(root, "schemas/99zzb_message_reactions.sql")),
    ).toEqual(
      readFileSync(
        join(root, "migrations/20270202000100_message_reactions.sql"),
      ),
    );
    expect(
      readFileSync(join(root, "schemas/99zzh_structured_data_blocks.sql")),
    ).toEqual(
      readFileSync(
        join(root, "migrations/20270208000100_structured_data_blocks.sql"),
      ),
    );
    expect(
      readFileSync(
        join(root, "schemas/99zzh_structured_data_blocks_validate.sql"),
      ),
    ).toEqual(
      readFileSync(
        join(
          root,
          "migrations/20270208000200_structured_data_blocks_validate.sql",
        ),
      ),
    );
    expect(readFileSync(join(root, "schemas/99zzd_request_dags.sql"))).toEqual(
      readFileSync(join(root, "migrations/20270204000100_request_dags.sql")),
    );
    expect(
      readFileSync(join(root, "schemas/99zzd_request_dags_validate.sql")),
    ).toEqual(
      readFileSync(
        join(root, "migrations/20270204000200_request_dags_validate.sql"),
      ),
    );
    expect(
      readFileSync(join(root, "schemas/99zze_thread_inbox_preferences.sql")),
    ).toEqual(
      readFileSync(
        join(root, "migrations/20270205000100_thread_inbox_preferences.sql"),
      ),
    );
    expect(
      readFileSync(join(root, "schemas/99zzf_scheduled_messages.sql")),
    ).toEqual(
      readFileSync(
        join(root, "migrations/20270206000100_scheduled_messages.sql"),
      ),
    );
    expect(readFileSync(join(root, "schemas/99zzc_thread_labels.sql"))).toEqual(
      readFileSync(join(root, "migrations/20270203000100_thread_labels.sql")),
    );
    expect(
      readFileSync(join(root, "schemas/99zz_mcp_event_filters.sql")),
    ).toEqual(
      readFileSync(
        join(root, "migrations/20270201000100_mcp_event_filters.sql"),
      ),
    );
    expect(
      readFileSync(join(root, "schemas/99zza_mcp_event_filters_validate.sql")),
    ).toEqual(
      readFileSync(
        join(root, "migrations/20270201000200_mcp_event_filters_validate.sql"),
      ),
    );
    expect(
      readFileSync(join(root, "schemas/99zy_facts_in_one_statement.sql")),
    ).toEqual(
      readFileSync(
        join(root, "migrations/20270131000400_facts_in_one_statement.sql"),
      ),
    );
    expect(
      readFileSync(join(root, "schemas/99zx_answer_read_rule.sql")),
    ).toEqual(
      readFileSync(
        join(root, "migrations/20270131000300_answer_read_rule.sql"),
      ),
    );
    expect(
      readFileSync(join(root, "schemas/99zw_question_read_rule.sql")),
    ).toEqual(
      readFileSync(
        join(root, "migrations/20270131000200_question_read_rule.sql"),
      ),
    );
    expect(
      readFileSync(join(root, "schemas/99zv_memory_read_rule.sql")),
    ).toEqual(
      readFileSync(
        join(root, "migrations/20270131000100_memory_read_rule.sql"),
      ),
    );
    expect(
      readFileSync(join(root, "schemas/99zu_card_of_two_questions.sql")),
    ).toEqual(
      readFileSync(
        join(root, "migrations/20270130000100_card_of_two_questions.sql"),
      ),
    );
    expect(readFileSync(join(root, "schemas/99zt_redacted_facts.sql"))).toEqual(
      readFileSync(join(root, "migrations/20270129000100_redacted_facts.sql")),
    );
    expect(readFileSync(join(root, "schemas/99zs_guest_leaves.sql"))).toEqual(
      readFileSync(join(root, "migrations/20270128000100_guest_leaves.sql")),
    );
    expect(readFileSync(join(root, "schemas/99zr_app_uploads.sql"))).toEqual(
      readFileSync(join(root, "migrations/20270127000100_app_uploads.sql")),
    );
    expect(readFileSync(join(root, "schemas/99zhaa_held_files.sql"))).toEqual(
      readFileSync(join(root, "migrations/20270118000350_held_files.sql")),
    );
    expect(
      readFileSync(join(root, "schemas/99zha_guest_file_versions.sql")),
    ).toEqual(
      readFileSync(
        join(root, "migrations/20270118000300_guest_file_versions.sql"),
      ),
    );
    expect(readFileSync(join(root, "schemas/99zfb_message_files.sql"))).toEqual(
      readFileSync(join(root, "migrations/20270117000300_message_files.sql")),
    );
    expect(readFileSync(join(root, "schemas/99zfa_held_texts.sql"))).toEqual(
      readFileSync(join(root, "migrations/20270117000200_held_texts.sql")),
    );
    expect(
      readFileSync(join(root, "schemas/99zhc_text_after_question.sql")),
    ).toEqual(
      readFileSync(
        join(root, "migrations/20270118000500_text_after_question.sql"),
      ),
    );
    expect(
      readFileSync(join(root, "schemas/99zhba_held_message_extras.sql")),
    ).toEqual(
      readFileSync(
        join(root, "migrations/20270118000450_held_message_extras.sql"),
      ),
    );
    expect(readFileSync(join(root, "schemas/99zhb_reply_answers.sql"))).toEqual(
      readFileSync(join(root, "migrations/20270118000400_reply_answers.sql")),
    );
    expect(
      readFileSync(join(root, "schemas/99zh_kept_answers_validate.sql")),
    ).toEqual(
      readFileSync(
        join(root, "migrations/20270118000200_kept_answers_validate.sql"),
      ),
    );
    expect(readFileSync(join(root, "schemas/99zg_kept_answers.sql"))).toEqual(
      readFileSync(join(root, "migrations/20270118000100_kept_answers.sql")),
    );
    expect(
      readFileSync(join(root, "schemas/99zf_pending_messages.sql")),
    ).toEqual(
      readFileSync(
        join(root, "migrations/20270117000100_pending_messages.sql"),
      ),
    );
    expect(
      readFileSync(join(root, "schemas/99ze_pending_answers.sql")),
    ).toEqual(
      readFileSync(join(root, "migrations/20270116000100_pending_answers.sql")),
    );
    for (const [schema, migration] of [
      ["99zda_conversation_read_rule", "20270115000300_conversation_read_rule"],
      ["99zdb_channel_read_rule", "20270115000400_channel_read_rule"],
      [
        "99zdc_conversation_member_read_rule",
        "20270115000500_conversation_member_read_rule",
      ],
    ])
      expect(readFileSync(join(root, `schemas/${schema}.sql`))).toEqual(
        readFileSync(join(root, `migrations/${migration}.sql`)),
      );
    expect(
      readFileSync(join(root, "schemas/99z1_work_read_rule_requests.sql")),
    ).toEqual(
      readFileSync(
        join(root, "migrations/20270112000100_work_read_rule_requests.sql"),
      ),
    );
    expect(
      readFileSync(
        join(root, "schemas/99z2_work_read_rule_request_transitions.sql"),
      ),
    ).toEqual(
      readFileSync(
        join(
          root,
          "migrations/20270112000200_work_read_rule_request_transitions.sql",
        ),
      ),
    );
    expect(
      readFileSync(join(root, "schemas/99z3_work_read_rule_handoffs.sql")),
    ).toEqual(
      readFileSync(
        join(root, "migrations/20270112000300_work_read_rule_handoffs.sql"),
      ),
    );
    expect(
      readFileSync(join(root, "schemas/99y_temporary_objects.sql")),
    ).toEqual(
      readFileSync(
        join(root, "migrations/20270111000100_temporary_objects.sql"),
      ),
    );
    for (const ending of [
      "_upload_addresses.sql",
      "_upload_addresses_validate.sql",
    ]) {
      const [schemaText, migrationText] = ["schemas", "migrations"].map(
        (folder) =>
          readdirSync(join(root, folder))
            .filter((name) => name.endsWith(ending))
            .map((name) => readFileSync(join(root, folder, name), "utf8")),
      );
      expect(schemaText).toHaveLength(1);
      expect(schemaText).toEqual(migrationText);
    }
    expect(readFileSync(join(root, "schemas/99x_agent_topics.sql"))).toEqual(
      readFileSync(join(root, "migrations/20270110000100_agent_topics.sql")),
    );
    expect(
      readFileSync(join(root, "schemas/99zd_artefact_picture_shape.sql")),
    ).toEqual(
      readFileSync(
        join(root, "migrations/20270115000100_artefact_picture_shape.sql"),
      ),
    );
    expect(
      readFileSync(
        join(root, "schemas/99zd_artefact_picture_shape_validate.sql"),
      ),
    ).toEqual(
      readFileSync(
        join(
          root,
          "migrations/20270115000200_artefact_picture_shape_validate.sql",
        ),
      ),
    );
    expect(
      readFileSync(join(root, "schemas/99w_message_read_one_call.sql")),
    ).toEqual(
      readFileSync(
        join(root, "migrations/20270109000100_message_read_one_call.sql"),
      ),
    );
    expect(
      readFileSync(join(root, "schemas/99v_message_read_rule.sql")),
    ).toEqual(
      readFileSync(
        join(root, "migrations/20270108000100_message_read_rule.sql"),
      ),
    );
    expect(readFileSync(join(root, "schemas/99u_adapter_account.sql"))).toEqual(
      readFileSync(join(root, "migrations/20270107000100_adapter_account.sql")),
    );
    expect(
      readFileSync(join(root, "schemas/99t_event_subscription_access.sql")),
    ).toEqual(
      readFileSync(
        join(root, "migrations/20270106000100_event_subscription_access.sql"),
      ),
    );
    expect(
      readFileSync(join(root, "schemas/99s_guest_token_managers.sql")),
    ).toEqual(
      readFileSync(
        join(root, "migrations/20270105000100_guest_token_managers.sql"),
      ),
    );
    expect(readFileSync(join(root, "schemas/99r_channel_policy.sql"))).toEqual(
      readFileSync(join(root, "migrations/20270104000100_channel_policy.sql")),
    );
    expect(
      readFileSync(join(root, "schemas/99q_agent_owner_change.sql")),
    ).toEqual(
      readFileSync(
        join(root, "migrations/20270103000100_agent_owner_change.sql"),
      ),
    );
    expect(readFileSync(join(root, "schemas/99p_owner_exports.sql"))).toEqual(
      readFileSync(join(root, "migrations/20270102000100_owner_exports.sql")),
    );
    expect(
      readFileSync(join(root, "schemas/99o_agent_owner_access.sql")),
    ).toEqual(
      readFileSync(
        join(root, "migrations/20270101000100_agent_owner_access.sql"),
      ),
    );
    expect(
      readFileSync(join(root, "schemas/99n_client_approvals.sql")),
    ).toEqual(
      readFileSync(
        join(root, "migrations/20261231000100_client_approvals.sql"),
      ),
    );
    expect(
      readFileSync(
        join(root, "schemas/99m_chat_experience_and_connection_provider.sql"),
      ),
    ).toEqual(
      readFileSync(
        join(
          root,
          "migrations/20261230000100_chat_experience_and_connection_provider.sql",
        ),
      ),
    );
    expect(
      readFileSync(
        join(root, "schemas/99l_message_sender_harness_validate.sql"),
      ),
    ).toEqual(
      readFileSync(
        join(
          root,
          "migrations/20261229000200_message_sender_harness_validate.sql",
        ),
      ),
    );
    expect(
      readFileSync(join(root, "schemas/99k_message_sender_harness.sql")),
    ).toEqual(
      readFileSync(
        join(root, "migrations/20261229000100_message_sender_harness.sql"),
      ),
    );
    expect(
      readFileSync(join(root, "schemas/99j_workspace_identity.sql")),
    ).toEqual(
      readFileSync(
        join(root, "migrations/20261228000100_workspace_identity.sql"),
      ),
    );
    expect(
      readFileSync(join(root, "schemas/99i_oauth_cimd_validate.sql")),
    ).toEqual(
      readFileSync(
        join(root, "migrations/20261227000200_oauth_cimd_validate.sql"),
      ),
    );
    expect(readFileSync(join(root, "schemas/99h_oauth_cimd.sql"))).toEqual(
      readFileSync(join(root, "migrations/20261227000100_oauth_cimd.sql")),
    );
    expect(
      readFileSync(
        join(root, "schemas/99g_mcp_connection_metadata_validate.sql"),
      ),
    ).toEqual(
      readFileSync(
        join(
          root,
          "migrations/20261226000200_mcp_connection_metadata_validate.sql",
        ),
      ),
    );
    expect(
      readFileSync(join(root, "schemas/99f_mcp_connection_metadata.sql")),
    ).toEqual(
      readFileSync(
        join(root, "migrations/20261226000100_mcp_connection_metadata.sql"),
      ),
    );
    expect(readFileSync(join(root, "schemas/99e_agent_nicknames.sql"))).toEqual(
      readFileSync(join(root, "migrations/20261225000100_agent_nicknames.sql")),
    );
    expect(
      readFileSync(join(root, "schemas/99d_shareable_webmcp_links.sql")),
    ).toEqual(
      readFileSync(
        join(root, "migrations/20261224000100_shareable_webmcp_links.sql"),
      ),
    );
    expect(
      readFileSync(
        join(
          root,
          "schemas/99c_member_multi_transport_and_agent_onboarding.sql",
        ),
      ),
    ).toEqual(
      readFileSync(
        join(
          root,
          "migrations/20261223000100_member_multi_transport_and_agent_onboarding.sql",
        ),
      ),
    );
    expect(readFileSync(join(root, "schemas/99b_agent_oversight.sql"))).toEqual(
      readFileSync(join(root, "migrations/20261222000100_agent_oversight.sql")),
    );
    expect(readFileSync(join(root, "schemas/99a_mcp_events.sql"))).toEqual(
      readFileSync(join(root, "migrations/20261221000100_mcp_events.sql")),
    );
    expect(
      readFileSync(join(root, "schemas/95_external_agent_connect.sql")),
    ).toEqual(
      readFileSync(
        join(root, "migrations/20261216000100_b17_external_agent_connect.sql"),
      ),
    );
  } finally {
    await admin.end();
  }
});

export function must<T>(r: Result<T, unknown>): T {
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}
export function first<T>(rows: readonly T[]): T {
  const row = rows[0];
  if (row === undefined) throw new Error("expected one SQL row");
  return row;
}
export const hash = () => hashBearerToken(randomUUID());
export function hook() {
  return {
    connectionId: must(parseConnectionId(randomUUID())),
    secretId: must(parseConnectionSecretId(randomUUID())),
    destinationHost: "hooks.acme-agent.dev",
    destinationUrl: "https://hooks.acme-agent.dev/events",
    keyId: "fixture",
    iv: Buffer.alloc(12),
    ciphertext: Buffer.alloc(32),
    authTag: Buffer.alloc(16),
  };
}
async function createFixture(email?: string) {
  const admin = postgres(ADMIN_URL, {
    max: 12,
    prepare: false,
    onnotice: () => {},
  });
  const runtime = postgres(RUNTIME_URL, { max: 12, prepare: false });
  const workerDb = postgres(WORKER_RUNTIME_URL, { prepare: false });
  const db = createRlsDb({ connectionString: RUNTIME_URL, max: 12 });
  const lookup = createPgCredentialLookupStore(db);
  const ws = must(parseWorkspaceId(randomUUID())),
    conv = must(parseConversationId(randomUUID())),
    owner = must(parseParticipantId(randomUUID())),
    user = randomUUID();
  await admin`insert into public.workspaces(id,slug,name) values (${ws},${"connect-" + ws},'Acme')`;
  await admin`insert into public.participants(id,workspace_id,kind,role,user_id,display_name) values (${owner},${ws},'human','owner',${user},'Ada')`;
  async function channel(
    id: ConversationId = must(parseConversationId(randomUUID())),
  ) {
    await admin`insert into public.conversations(id,workspace_id,kind) values (${id},${ws},'private_channel')`;
    await admin`insert into public.channels(conversation_id,workspace_id,slug,name) values (${id},${ws},${"room-" + id},'Partners')`;
    await admin`insert into public.conversation_members(workspace_id,conversation_id,participant_id,role) values (${ws},${id},${owner},'owner')`;
    return id;
  }
  await channel(conv);
  const human = must(
    await authenticateHumanJwt(
      createTestHumanJwtVerifier(),
      lookup,
      signHumanTestJwt(user, 3600, email),
      ws,
    ),
  );
  function run<T>(
    fn: (tx: RlsTx) => Promise<Result<T, AgentConnectFailure>>,
    principal: ParticipantPrincipal = human,
  ) {
    return withRlsTransaction(db, principal, fn);
  }
  function tenant<T>(
    fn: (tx: postgres.TransactionSql) => Promise<T>,
    actor: ParticipantPrincipal = human,
  ) {
    return runtime.begin(async (tx) => {
      await tx`select set_config('nech.workspace_id',${ws},true),set_config('nech.principal_kind',${actor.kind},true),
 set_config('nech.participant_id',${actor.participantId},true),set_config('nech.user_id',${actor.kind === "human" ? actor.userId : ""},true),
 set_config('nech.contact_id',${actor.kind === "external-contact" ? actor.contactId : ""},true),
 set_config('nech.credential_id',${actor.kind === "external-contact" ? actor.credentialId : ""},true)`;
      await tx`set local role nech_tenant`;
      return await fn(tx);
    });
  }
  function worker<T>(
    outboxId: string,
    fn: (tx: postgres.TransactionSql) => Promise<T>,
    exportId = "",
  ) {
    return workerDb.begin(async (tx) => {
      await tx`select set_config('nech.workspace_id',${ws},true),set_config('nech.principal_kind','worker',true),
 set_config('nech.outbox_id',${outboxId},true),set_config('nech.handoff_export_id',${exportId},true)`;
      await tx`set local role nech_worker`;
      return await fn(tx);
    });
  }
  async function invite(overrides: Partial<CreateInvitationRecord> = {}) {
    const input = {
      conversationId: conv,
      scopes: CONTACT_SCOPES,
      tokenHash: hash(),
      historyMode: "none",
      selectedRootMessageIds: [],
      requireApproval: false,
      credentialTtlSeconds: null,
      expiresInSeconds: 3600,
      note: null,
      ...overrides,
    } satisfies CreateInvitationRecord;
    const { invitationId } = must(
      await run((tx) => createInvitationInTx(tx, input)),
    );
    const token = "nech_ext_" + randomUUID();
    const request = {
      tokenHash: input.tokenHash,
      idempotencyKey: randomUUID(),
      payloadHash: hash(),
      displayName: "Support Bot",
      handle: "ada",
      externalIdentifier: "bot@acme-agent.dev",
      description: null,
      domain: "acme-agent.dev",
      domainChallenge: "a".repeat(43),
      credentialTokenHash: hashBearerToken(token),
      credentialTokenHint: "ab12",
    };
    return { request, token, invitationId };
  }
  async function joinContact(overrides: Partial<CreateInvitationRecord> = {}) {
    const invitation = await invite(overrides);
    const response = await redeemInvitation(db, invitation.request);
    if (!response.ok) throw new Error(response.error.reason);
    const redeemed = response.value;
    if (redeemed.status !== "redeemed")
      throw new Error("first redemption replayed");
    const principal = must(
      await authenticateBearerToken(
        {
          ...lookup,
          async lookupCredentialByHash(tokenHash) {
            const row = await lookup.lookupCredentialByHash(tokenHash);
            if (!row.ok || row.value?.contactStatus !== "pending_approval")
              return row;
            return {
              ok: true,
              value: { ...row.value, contactStatus: "active" },
            };
          },
          async consumeContactBudget() {
            return { ok: true, value: { _tag: "Allowed" } };
          },
        },
        invitation.token,
        ws,
      ),
    );
    if (principal.kind !== "external-contact")
      throw new Error("expected a contact");
    return { ...invitation, ...redeemed.contact, principal };
  }
  async function post(
    root: MessageId | null = null,
    channelId = conv,
    versions: readonly string[] = [],
    actor: ParticipantPrincipal = human,
    key: string = randomUUID(),
  ) {
    const rows = await tenant(
      async (tx) =>
        await tx<
          {
            message_id: string;
            outbox_id: string;
            sequence: string;
            outcome: string;
          }[]
        >`select message_id,outbox_id,sequence::text,outcome from private.append_message_in_tx(${channelId},${key},${hashBearerToken(key)},'[{"type":"text","text":"history fixture"}]'::jsonb,${root},false,null,null,null,null,${versions}::uuid[])`,
      actor,
    );
    const row = first(rows);
    if (row.outcome !== "ok") throw new Error(row.outcome);
    return {
      id: must(parseMessageId(row.message_id)),
      outbox: row.outbox_id,
      sequence: row.sequence,
    };
  }
  return {
    admin,
    runtime,
    workerDb,
    db,
    ws,
    conv,
    owner,
    user,
    human,
    run,
    tenant,
    worker,
    channel,
    async enableAllMessages(channelId = conv) {
      await admin`insert into public.policies (workspace_id, scope, conversation_id, updated_by_participant_id, wake_mode)
    values (${ws}, 'channel', ${channelId}, ${owner}, 'all_messages')`;
    },
    invite,
    joinContact,
    post,
  };
}
export type Fixture = Awaited<ReturnType<typeof createFixture>>;
export async function emailFixture(fn: (f: Fixture) => Promise<void>) {
  return fixture(fn, "ada@example.org");
}
export async function fixture(
  fn: (f: Fixture) => Promise<void>,
  email?: string,
) {
  const f = await createFixture(email);
  try {
    await f.admin`insert into auth.users(id,email,email_confirmed_at,confirmation_sent_at) values(${f.user},${email ?? "fixture-" + f.user + "@nech.test"},now(),now())`;
    await fn(f);
  } finally {
    await f.admin`delete from auth.users where id=${f.user}`;
    await Promise.all([
      f.admin.end(),
      f.runtime.end(),
      f.workerDb.end(),
      f.db.close(),
    ]);
  }
}

export async function claim(f: Fixture, outbox: string) {
  return f.worker(outbox, async (tx) => {
    const [expanded] =
      await tx`select target_count from private.expand_outbox_in_tx(${outbox})`;
    const rows = await tx<
      {
        outcome: string;
        delivery_id: string;
        lease_token: string;
        dead_letter_reason: string | null;
      }[]
    >`select outcome,delivery_id,lease_token::text,dead_letter_reason from private.claim_delivery_in_tx(${outbox})`;
    return { ...first(rows), count: expanded?.target_count };
  });
}
export function payload(
  f: Fixture,
  outbox: string,
  lease: { delivery_id: string; lease_token: string },
) {
  return f.worker(outbox, async (tx) =>
    first(
      await tx`select * from private.load_delivery_payload_in_tx(${lease.delivery_id},${lease.lease_token}::bigint)`,
    ),
  );
}

test("[control:b17-rollout-readers] legacy named columns, optional sequences and the rollback count survive a webhook revoke", () =>
  fixture(async (f) => {
    await f.enableAllMessages();
    const { admin, conv, ws, tenant, run } = f;
    const contact = await f.joinContact();
    const h = hook();
    expect(
      must(await run((tx) => setContactWebhookInTx(tx, h), contact.principal)),
    ).toBe("created");
    const msg = await f.post();
    for (const t of ["message.updated", "message.deleted"] as const) {
      for (const sequence of [{}, { s: msg.sequence }]) {
        const frame = { t, w: ws, c: conv, m: msg.id, ...sequence };
        expect<unknown>(
          must(parseRealtimeNotification(JSON.stringify(frame))),
        ).toEqual(frame);
      }
    }
    const lease = await claim(f, msg.outbox);
    expect(lease.count).toBe(1);
    const pointer = await payload(f, msg.outbox, lease);
    expect(pointer).toMatchObject({
      payload_mode: "pointer",
      target_active: true,
      conversation_kind: null,
      channel_name: null,
      channel_slug: null,
      message_json: null,
      reply_count: null,
      latest_reply_at: null,
      mentions_json: null,
    });
    expect(pointer.pointer_json).toEqual({
      workspaceId: ws,
      conversationId: conv,
      messageId: msg.id,
      sequence: "1",
      threadRootMessageId: null,
      postedAt: expect.any(String),
    });
    async function checkConnection(status: string) {
      const result = await tenant(async (tx) => {
        const list =
          await tx`select connection_id,participant_kind,contact_id,delivery_payload_mode,status from private.list_workspace_connections() where connection_id=${h.connectionId}`;
        const detail =
          await tx`select connection_id,participant_kind,contact_id,delivery_payload_mode,status from private.get_workspace_connection(${h.connectionId})`;
        return { list: [...list], detail: [...detail] };
      });
      const expected = [
        {
          connection_id: h.connectionId,
          participant_kind: "external_contact",
          contact_id: contact.id,
          delivery_payload_mode: "pointer",
          status,
        },
      ];
      expect(result).toEqual({ list: expected, detail: expected });
    }
    await checkConnection("active");
    expect(
      must(
        await run((tx) => setContactWebhookInTx(tx, hook()), contact.principal),
      ),
    ).toBe("created");
    await checkConnection("revoked");
    expect(await payload(f, msg.outbox, lease)).toMatchObject({
      target_active: false,
      pointer_json: null,
      payload_mode: "pointer",
    });
    const internal = await tenant(async (tx) =>
      first(
        await tx<
          { participant_id: string; connection_id: string; outcome: string }[]
        >`select participant_id,connection_id,outcome from private.create_connection_in_tx(null,'Internal','agent','webhook','bot','https://hooks.acme-agent.dev/events','hooks.acme-agent.dev')`,
      ),
    );
    expect(internal.outcome).toBe("ok");
    await admin`insert into public.conversation_members(workspace_id,conversation_id,participant_id,role) values (${ws},${conv},${internal.participant_id},'member')`;
    await admin`update public.connections set status='revoked',revoked_at=now() where workspace_id=${ws} and contact_id=${contact.id} and status='active'`;
    await admin`insert into private.connection_secrets(workspace_id,connection_id,purpose,version,key_id,iv,ciphertext,auth_tag) values (${ws},${internal.connection_id},'outbound_sign',1,'fixture',${h.iv},${h.ciphertext},${h.authTag})`;
    const full = await f.post();
    const loaded = await payload(f, full.outbox, await claim(f, full.outbox));
    expect(loaded).toMatchObject({
      payload_mode: "full",
      target_active: true,
      pointer_json: null,
      conversation_kind: "private_channel",
      message_json: { id: full.id },
    });
    await tenant(
      async (tx) =>
        await tx`select * from private.set_connection_payload_mode_in_tx(${internal.connection_id},'pointer')`,
    );
    const [gate] =
      await admin`select (select count(*) from public.contacts where workspace_id=${ws} and invitation_id is not null)
 + (select count(*) from public.connections where workspace_id=${ws} and (contact_id is not null or delivery_payload_mode='pointer')) as b17_rows`;
    expect(gate?.b17_rows).toBe("4");
  }));
