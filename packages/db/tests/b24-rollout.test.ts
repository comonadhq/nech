import { expect, test } from "bun:test";
import postgres, { type Sql } from "postgres";
import { withMigrationDatabase } from "./support/temp-db";
import { ADMIN_URL } from "./test-env";

async function catalog(db: Sql) {
  const schemas = ["public", "private", "util"];
  const tables =
    await db`select schemaname,tablename,rowsecurity from pg_tables where schemaname in ${db(schemas)} order by 1,2`;
  const columns =
    await db`select table_schema,table_name,column_name,data_type,udt_name,is_nullable,column_default
    from information_schema.columns c where table_schema in ${db(schemas)} and exists
    (select 1 from pg_tables t where t.schemaname=c.table_schema and t.tablename=c.table_name) order by 1,2,3`;
  const functions =
    await db`select n.nspname, p.proname,pg_get_function_identity_arguments(p.oid) as signature,pg_get_functiondef(p.oid) as definition
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ${db(schemas)}
    and not exists (select 1 from pg_depend d where d.classid='pg_proc'::regclass and d.objid=p.oid and d.deptype='e') order by 1,2,3`;
  const policies =
    await db`select schemaname,tablename,policyname,permissive,roles::text,cmd,qual,with_check from pg_policies
    where schemaname in ${db(schemas)} order by 1,2,3`;
  return {
    tables: [...tables],
    columns: [...columns],
    functions: [...functions],
    policies: [...policies],
  };
}

test("[control:b24-rollout-rollback] the populated B22 database reaches the live B23 catalog and B24 needs no down migration", async () => {
  await withMigrationDatabase(async (db, _name, files, apply) => {
    expect(files).toHaveLength(89);
    const addMetadata = files.at(24);
    const validateMetadata = files.at(25);
    const addCimd = files.at(26);
    const validateCimd = files.at(27);
    const addWorkspaceIdentity = files.at(28);
    const addSenderHarness = files.at(29);
    const validateSenderHarness = files.at(30);
    const addChatExperience = files.at(31);
    const addClientApprovals = files.at(32);
    const restrictConsent = files.at(33);
    const restrictExports = files.at(34);
    const endForeignAccess = files.at(35);
    const decideChannelPolicy = files.at(36);
    const replaceGuestToken = files.at(37);
    const limitEventSubscriptions = files.at(38);
    const keepAdapterAccount = files.at(39);
    const readOncePerStatement = files.at(40);
    const readWithOneCall = files.at(41);
    const describeAgents = files.at(42);
    const limitTemporaryObjects = files.at(43);
    const readRequestsOnce = files.at(44);
    const readTransitionsOnce = files.at(45);
    const readHandoffsOnce = files.at(46);
    const keepPictureShape = files.at(47);
    const validatePictureShape = files.at(48);
    const readChatsOnce = files.at(49);
    const readChannelsOnce = files.at(50);
    const readMembersOnce = files.at(51);
    const holdOutsideAnswers = files.at(52);
    const holdOutsideMessages = files.at(53);
    const listHeldTexts = files.at(54);
    const closeMessageFiles = files.at(55);
    const keepAnswers = files.at(56);
    const checkKeptAnswers = files.at(57);
    const limitGuestFiles = files.at(58);
    const openHeldFiles = files.at(59);
    const findReplies = files.at(60);
    const makeUploadAddresses = files.at(61);
    const validateExportFailures = files.at(62);
    const showExtras = files.at(63);
    const findLaterText = files.at(64);
    const sendFromApp = files.at(65);
    const endGuestAccess = files.at(66);
    const emptyFacts = files.at(67);
    const nameOneAsker = files.at(68);
    const readMemoryOnce = files.at(69);
    const readQuestionsOnce = files.at(70);
    const readAnswersOnce = files.at(71);
    const scheduled = files.at(80);
    const preference = files.at(79);
    const dag = files.at(77),
      validateDag = files.at(78);
    const labels = files.at(76);
    const reactions = files.at(75);
    const eventFilters = files.at(73);
    const validateEventFilters = files.at(74);
    const describeFactsOnce = files.at(72);
    if (
      addMetadata !== "20261226000100_mcp_connection_metadata.sql" ||
      validateMetadata !==
        "20261226000200_mcp_connection_metadata_validate.sql" ||
      addCimd !== "20261227000100_oauth_cimd.sql" ||
      validateCimd !== "20261227000200_oauth_cimd_validate.sql" ||
      addWorkspaceIdentity !== "20261228000100_workspace_identity.sql" ||
      addSenderHarness !== "20261229000100_message_sender_harness.sql" ||
      validateSenderHarness !==
        "20261229000200_message_sender_harness_validate.sql" ||
      addChatExperience !==
        "20261230000100_chat_experience_and_connection_provider.sql" ||
      addClientApprovals !== "20261231000100_client_approvals.sql" ||
      restrictConsent !== "20270101000100_agent_owner_access.sql" ||
      restrictExports !== "20270102000100_owner_exports.sql" ||
      endForeignAccess !== "20270103000100_agent_owner_change.sql" ||
      decideChannelPolicy !== "20270104000100_channel_policy.sql" ||
      replaceGuestToken !== "20270105000100_guest_token_managers.sql" ||
      limitEventSubscriptions !==
        "20270106000100_event_subscription_access.sql" ||
      keepAdapterAccount !== "20270107000100_adapter_account.sql" ||
      readOncePerStatement !== "20270108000100_message_read_rule.sql" ||
      readWithOneCall !== "20270109000100_message_read_one_call.sql" ||
      describeAgents !== "20270110000100_agent_topics.sql" ||
      limitTemporaryObjects !== "20270111000100_temporary_objects.sql" ||
      readRequestsOnce !== "20270112000100_work_read_rule_requests.sql" ||
      readTransitionsOnce !==
        "20270112000200_work_read_rule_request_transitions.sql" ||
      readHandoffsOnce !== "20270112000300_work_read_rule_handoffs.sql" ||
      keepPictureShape !== "20270115000100_artefact_picture_shape.sql" ||
      validatePictureShape !==
        "20270115000200_artefact_picture_shape_validate.sql" ||
      readChatsOnce !== "20270115000300_conversation_read_rule.sql" ||
      readChannelsOnce !== "20270115000400_channel_read_rule.sql" ||
      readMembersOnce !== "20270115000500_conversation_member_read_rule.sql" ||
      holdOutsideAnswers !== "20270116000100_pending_answers.sql" ||
      holdOutsideMessages !== "20270117000100_pending_messages.sql" ||
      listHeldTexts !== "20270117000200_held_texts.sql" ||
      closeMessageFiles !== "20270117000300_message_files.sql" ||
      keepAnswers !== "20270118000100_kept_answers.sql" ||
      checkKeptAnswers !== "20270118000200_kept_answers_validate.sql" ||
      limitGuestFiles !== "20270118000300_guest_file_versions.sql" ||
      openHeldFiles !== "20270118000350_held_files.sql" ||
      findReplies !== "20270118000400_reply_answers.sql" ||
      !makeUploadAddresses?.endsWith("_upload_addresses.sql") ||
      !validateExportFailures?.endsWith("_upload_addresses_validate.sql") ||
      showExtras !== "20270118000450_held_message_extras.sql" ||
      findLaterText !== "20270118000500_text_after_question.sql" ||
      sendFromApp !== "20270127000100_app_uploads.sql" ||
      endGuestAccess !== "20270128000100_guest_leaves.sql" ||
      emptyFacts !== "20270129000100_redacted_facts.sql" ||
      nameOneAsker !== "20270130000100_card_of_two_questions.sql" ||
      readMemoryOnce !== "20270131000100_memory_read_rule.sql" ||
      readQuestionsOnce !== "20270131000200_question_read_rule.sql" ||
      readAnswersOnce !== "20270131000300_answer_read_rule.sql" ||
      describeFactsOnce !== "20270131000400_facts_in_one_statement.sql" ||
      scheduled !== "20270206000100_scheduled_messages.sql" ||
      preference !== "20270205000100_thread_inbox_preferences.sql" ||
      dag !== "20270204000100_request_dags.sql" ||
      validateDag !== "20270204000200_request_dags_validate.sql" ||
      labels !== "20270203000100_thread_labels.sql" ||
      reactions !== "20270202000100_message_reactions.sql" ||
      eventFilters !== "20270201000100_mcp_event_filters.sql" ||
      validateEventFilters !== "20270201000200_mcp_event_filters_validate.sql"
    )
      throw new Error(
        "expected metadata (25, 26), CIMD (27, 28), workspace identity (29), sender harness (30, 31), chat experience (32), client approvals (33), Agent Owner consent (34), owner exports (35), Agent Owner change (36), Channel Policy (37), guest token managers (38), event subscription access (39), Adapter account (40), Message read rule (41), Message read in one call (42), agent topics (43), temporary objects (44), Work read rules (45, 46, 47), picture shape (48, 49), the read rules of Conversations (50), Channels (51), members (52), Pending Answers (53), waiting Messages (54), held texts (55), message files (56), kept answers (57), their checks (58), the files of a guest (59), the files of a held text (60), replies (61), upload addresses (62, 63), what goes out with a held Message (64), and the text after a question (65), uploads of the app (66), the end of an access of a guest (67), the text of a redacted source (68), the card of two questions (69), the read rules of Memory and of questions (70, 71, 72), the facts of a page (73) and MCP Event filters (74, 75) and Message reactions (76) and Thread labels (77) and request plans (78, 79) and inbox preferences (80) and scheduled messages (81) and sandbox tokens (82, 83) and data blocks (84, 85) migrations",
      );
    for (const file of files.slice(0, 28)) await apply(file);
    const workspaceId = crypto.randomUUID();
    const owner = crypto.randomUUID();
    const creatorUserId = crypto.randomUUID();
    const legacyClientId = crypto.randomUUID();
    await db`insert into public.workspaces(id,slug,name,created_by_user_id,creation_idempotency_key) values (${workspaceId},'old-workspace','Old Workspace',${creatorUserId},'legacy-create-key')`;
    await db`insert into public.participants(id,workspace_id,kind,role,user_id,display_name) values (${owner},${workspaceId},'human','owner',gen_random_uuid(),'Owner')`;
    await db`insert into private.oauth_clients(id,client_name,redirect_uris,scopes) values (${legacyClientId},'Legacy Pre-M25',array['http://127.0.0.1/cb'],array['messages:read'])`;
    await apply(addMetadata);
    const metadataConstraintNames = [
      "oauth_clients_client_uri_check",
      "oauth_clients_logo_uri_check",
      "oauth_clients_policy_uri_check",
      "oauth_clients_tos_uri_check",
    ];
    const afterM25 = await db<
      { readonly conname: string; readonly convalidated: boolean }[]
    >`select conname, convalidated from pg_constraint where conrelid = 'private.oauth_clients'::regclass and conname in ${db(metadataConstraintNames)} order by conname`;
    expect([...afterM25]).toEqual(
      metadataConstraintNames.map((conname) => ({
        conname,
        convalidated: false,
      })),
    );
    await apply(validateMetadata);
    const afterM26 = await db<
      { readonly conname: string; readonly convalidated: boolean }[]
    >`select conname, convalidated from pg_constraint where conrelid = 'private.oauth_clients'::regclass and conname in ${db(metadataConstraintNames)} order by conname`;
    expect([...afterM26]).toEqual(
      metadataConstraintNames.map((conname) => ({
        conname,
        convalidated: true,
      })),
    );
    await apply(addCimd);
    const cimdConstraintNames = [
      "oauth_clients_client_id_uri_check",
      "oauth_clients_metadata_cache_mode_check",
      "oauth_clients_metadata_freshness_source_check",
      "oauth_clients_metadata_max_age_check",
      "oauth_clients_metadata_timestamps_check",
      "oauth_clients_metadata_validators_check",
    ];
    const afterM27 = await db<
      { readonly conname: string; readonly convalidated: boolean }[]
    >`select conname, convalidated from pg_constraint where conrelid = 'private.oauth_clients'::regclass and conname in ${db(cimdConstraintNames)} order by conname`;
    expect([...afterM27]).toEqual(
      cimdConstraintNames.map((conname) => ({
        conname,
        convalidated: false,
      })),
    );
    await apply(validateCimd);
    const afterM28 = await db<
      { readonly conname: string; readonly convalidated: boolean }[]
    >`select conname, convalidated from pg_constraint where conrelid = 'private.oauth_clients'::regclass and conname in ${db(cimdConstraintNames)} order by conname`;
    expect([...afterM28]).toEqual(
      cimdConstraintNames.map((conname) => ({
        conname,
        convalidated: true,
      })),
    );
    await apply(addWorkspaceIdentity);
    await apply(addSenderHarness);
    const senderHarnessConstraints = [
      "messages_sender_harness_check",
      "messages_sender_harness_purged_check",
    ];
    const afterM30 = await db<
      { readonly conname: string; readonly convalidated: boolean }[]
    >`select conname, convalidated from pg_constraint where conrelid = 'public.messages'::regclass and conname in ${db(senderHarnessConstraints)} order by conname`;
    expect([...afterM30]).toEqual(
      senderHarnessConstraints.map((conname) => ({
        conname,
        convalidated: false,
      })),
    );
    await apply(validateSenderHarness);
    const afterM31 = await db<
      { readonly conname: string; readonly convalidated: boolean }[]
    >`select conname, convalidated from pg_constraint where conrelid = 'public.messages'::regclass and conname in ${db(senderHarnessConstraints)} order by conname`;
    expect([...afterM31]).toEqual(
      senderHarnessConstraints.map((conname) => ({
        conname,
        convalidated: true,
      })),
    );
    await apply(addChatExperience);
    await apply(addClientApprovals);
    await apply(restrictConsent);
    await apply(restrictExports);
    await apply(endForeignAccess);
    await apply(decideChannelPolicy);
    await apply(replaceGuestToken);
    await apply(limitEventSubscriptions);
    await apply(keepAdapterAccount);
    await apply(readOncePerStatement);
    await apply(readWithOneCall);
    await apply(describeAgents);
    await apply(limitTemporaryObjects);
    await apply(readRequestsOnce);
    await apply(readTransitionsOnce);
    await apply(readHandoffsOnce);
    await apply(keepPictureShape);
    const pictureChecks = () => db`
      select conname as name, convalidated as "isValidated"
        from pg_constraint
       where conname in ('artefact_versions_picture_shape_check', 'contact_rate_limits_bucket_check')
       order by conname`;
    expect([...(await pictureChecks())]).toEqual([
      { name: "artefact_versions_picture_shape_check", isValidated: false },
      { name: "contact_rate_limits_bucket_check", isValidated: false },
    ]);
    await apply(validatePictureShape);
    expect([...(await pictureChecks())]).toEqual([
      { name: "artefact_versions_picture_shape_check", isValidated: true },
      { name: "contact_rate_limits_bucket_check", isValidated: true },
    ]);
    await apply(readChatsOnce);
    await apply(readChannelsOnce);
    await apply(readMembersOnce);
    await apply(holdOutsideAnswers);
    await apply(holdOutsideMessages);
    await apply(listHeldTexts);
    await apply(closeMessageFiles);
    await apply(keepAnswers);
    await apply(checkKeptAnswers);
    await apply(limitGuestFiles);
    await apply(openHeldFiles);
    await apply(findReplies);
    await apply(makeUploadAddresses);
    await apply(validateExportFailures);
    await apply(showExtras);
    await apply(findLaterText);
    await apply(sendFromApp);
    await apply(endGuestAccess);
    await apply(emptyFacts);
    await apply(nameOneAsker);
    await apply(readMemoryOnce);
    await apply(readQuestionsOnce);
    await apply(readAnswersOnce);
    await apply(describeFactsOnce);
    await apply(eventFilters);
    await apply(validateEventFilters);
    await apply(reactions);
    await apply(labels);
    await apply(dag);
    await apply(validateDag);
    await apply(preference);
    await apply(scheduled);
    await apply("20270207000100_sandbox_tokens.sql");
    await apply("20270207000200_sandbox_tokens_validate.sql");
    await apply("20270208000100_structured_data_blocks.sql");
    await apply("20270208000200_structured_data_blocks_validate.sql");
    await apply("20270209000100_channel_group_paths.sql");
    await apply("20270209000200_channel_group_paths_validate.sql");
    await apply("20270210000100_channel_sync.sql");
    await apply("20270210000200_channel_sync_validate.sql");

    expect([
      ...(await db`select id,created_slug,created_name from public.workspaces where id=${workspaceId}`),
    ]).toEqual([
      {
        id: workspaceId,
        created_slug: "old-workspace",
        created_name: "Old Workspace",
      },
    ]);
    expect([
      ...(await db`select id,display_name from public.participants where workspace_id=${workspaceId}`),
    ]).toEqual([{ id: owner, display_name: "Owner" }]);
    expect([
      ...(await db`select id,logo_uri,client_uri,policy_uri,tos_uri,client_id_uri,metadata_cache_mode,metadata_cache_freshness_source,metadata_cache_max_age_seconds,metadata_etag,metadata_last_modified,metadata_cached_at,metadata_expires_at from private.oauth_clients where id=${legacyClientId}`),
    ]).toEqual([
      {
        id: legacyClientId,
        logo_uri: null,
        client_uri: null,
        policy_uri: null,
        tos_uri: null,
        client_id_uri: null,
        metadata_cache_mode: null,
        metadata_cache_freshness_source: null,
        metadata_cache_max_age_seconds: null,
        metadata_etag: null,
        metadata_last_modified: null,
        metadata_cached_at: null,
        metadata_expires_at: null,
      },
    ]);
    const live = postgres(ADMIN_URL, { max: 1 });
    try {
      const expected = await catalog(live);
      const actual = await catalog(db);
      expect(actual.tables).toEqual(expected.tables);
      expect(actual.columns).toEqual(expected.columns);
      expect(actual.functions).toEqual(expected.functions);
      expect(actual.policies).toEqual(expected.policies);
      const allConstraints = [
        ...metadataConstraintNames,
        ...cimdConstraintNames,
      ].sort();
      const liveConstraints = await live<
        { readonly conname: string; readonly convalidated: boolean }[]
      >`select conname, convalidated from pg_constraint where conrelid = 'private.oauth_clients'::regclass and conname in ${live(allConstraints)} order by conname`;
      expect([...liveConstraints]).toEqual(
        allConstraints.map((conname) => ({ conname, convalidated: true })),
      );
    } finally {
      await live.end();
    }
  });
}, 30000);
