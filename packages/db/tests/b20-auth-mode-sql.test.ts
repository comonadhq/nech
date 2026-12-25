import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import type postgres from "postgres";
import { first, fixture, type Fixture } from "./b17-schema-counts.test";
import { telegram } from "./b20-adapters-sql.test";

test("[control:b20-auth-mode-sql] only JWT owners can manage channels, policies and adapters", () =>
  fixture(async (f) => {
    const { binding } = await telegram(f);
    const scopes = first(
      await f.admin<
        { scopes: string[] }[]
      >`select private.participant_scopes() scopes`,
    ).scopes.sort();
    const allowed = [
      "approvals:read",
      "approvals:write",
      "messages:read",
      "messages:send",
    ];
    for (const mode of ["adapter", "unknown", "supabase-jwt"]) {
      await f.tenant(async (tx) => {
        await tx`select set_config('nech.auth_mode',${mode},true)`;
        const jwt = mode === "supabase-jwt";
        expect(
          first(
            await tx`select private.is_active_principal() active, private.is_workspace_admin() admin, private.is_workspace_owner() owner,
private.can_manage_channel(${f.ws},${f.conv}) manage,array(select s from unnest(${scopes}::text[]) s where private.has_scope(s)) scopes`,
          ),
        ).toEqual({
          active: mode !== "unknown",
          admin: jwt,
          owner: jwt,
          manage: jwt,
          scopes: jwt ? scopes : mode === "adapter" ? allowed : [],
        });
        const result = jwt ? "ok" : "forbidden";
        for (const conversation of [null, f.conv])
          expect(
            first(
              await tx`select outcome from private.set_policy_in_tx(${conversation === null ? "workspace" : "channel"},${conversation},null,null,0,'{"maxHopDepth":2}')`,
            ).outcome,
          ).toBe(result);
        expect(
          first(
            await tx`select outcome from private.set_adapter_in_tx(null,'email',0,'{"displayName":"Mail","emailFrom":"a@example.org","emailReplyDomain":"example.org","status":"active"}')`,
          ).outcome,
        ).toBe(result);
        expect(
          first(
            await tx`select private.revoke_adapter_binding_in_tx(${binding}) outcome`,
          ).outcome,
        ).toBe(result);
      });
    }
  }));

export async function append(tx: postgres.TransactionSql, f: Fixture) {
  return first(
    await tx`select outcome from private.append_message_in_tx(${f.conv},${randomUUID()},repeat('a',64),'[{"type":"text","text":"Reply"}]',null,false,null,null,null,null,null)`,
  ).outcome;
}

test("[control:b20-adapter-auth] both commands require a live binding on an enabled adapter", () =>
  fixture(async (f) => {
    const c = await f.joinContact();
    const approval = await f.tenant(
      async (tx) =>
        first(
          await tx<
            { outcome: string; approval_id: string }[]
          >`select outcome,approval_id from private.request_approval_in_tx(
${f.conv},${f.owner},'publish','{}','44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a','Review','Publish',${randomUUID()})`,
        ),
      c.principal,
    );
    expect(approval.outcome).toBe("ok");
    const { adapter, binding } = await telegram(f);
    async function commands(mode: string) {
      return f.tenant(async (tx) => {
        await tx`select set_config('nech.auth_mode',${mode},true)`;
        return [
          await append(tx, f),
          first(
            await tx`select outcome from private.decide_approval_in_tx(${approval.approval_id},'approve',null,${randomUUID()})`,
          ).outcome,
        ];
      });
    }
    const denied = ["forbidden_scope", "forbidden"];
    expect(await commands("unknown")).toEqual(denied);
    await f.admin`update public.adapters set status='disabled',disabled_at=now() where id=${adapter}`;
    expect(await commands("adapter")).toEqual(denied);
    await f.admin`update public.adapters set status='active',disabled_at=null where id=${adapter}`;
    expect(await commands("adapter")).toEqual(["ok", "ok"]);
    expect(
      await f.tenant(
        async (tx) =>
          first(
            await tx`select private.revoke_adapter_binding_in_tx(${binding}) outcome`,
          ).outcome,
      ),
    ).toBe("ok");
    expect(await commands("adapter")).toEqual(denied);
  }));
test("Adapter sessions refuse seven restricted operations", () =>
  fixture(async (f) => {
    await telegram(f);
    const message = await f.post();
    const user = randomUUID(),
      member = randomUUID();
    await f.admin`insert into public.participants(id,workspace_id,kind,role,user_id,display_name) values (${member},${f.ws},'human','member',${user},'Reviewer')`;
    await f.admin`insert into public.conversation_members(workspace_id,conversation_id,participant_id,role) values (${f.ws},${f.conv},${member},'member')`;
    const hash =
      "44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a";
    const request = async (tx: postgres.TransactionSql) =>
      first(
        await tx`select outcome,approval_id from private.request_approval_in_tx(${f.conv},${member},'publish','{}',${hash},'Review','Publish',${randomUUID()})`,
      );
    const pending = await f.tenant(request),
      approved = await f.tenant(request);
    expect([pending.outcome, approved.outcome]).toEqual(["ok", "ok"]);
    await f.tenant(async (tx) => {
      await tx`select set_config('nech.user_id',${user},true),set_config('nech.participant_id',${member},true)`;
      expect(
        first(
          await tx`select outcome from private.decide_approval_in_tx(${approved.approval_id},'approve',null,${randomUUID()})`,
        ).outcome,
      ).toBe("ok");
    });
    await f.tenant(async (tx) => {
      await tx`select set_config('nech.auth_mode','adapter',true)`;
      expect([
        first(
          await tx`select outcome from private.issue_stream_ticket(encode(sha256(convert_to(${randomUUID()},'UTF8')),'hex'),${f.conv},now()+interval '5 minutes')`,
        ).outcome,
        first(
          await tx`select outcome from private.edit_message_in_tx(${f.conv},${message.id},'[{"type":"text","text":"Edit"}]',false,null,0)`,
        ).outcome,
        first(
          await tx`select outcome from private.delete_message_in_tx(${f.conv},${message.id})`,
        ).outcome,
        first(
          await tx`select outcome from private.mark_conversation_read_in_tx(${f.conv},1)`,
        ).outcome,
        (await request(tx)).outcome,
        first(
          await tx`select outcome from private.cancel_approval_in_tx(${pending.approval_id})`,
        ).outcome,
        first(
          await tx`select outcome from private.consume_approval_in_tx(${approved.approval_id},'publish',${hash},null,null,${randomUUID()})`,
        ).outcome,
      ]).toEqual([
        "forbidden",
        "forbidden_scope",
        "forbidden_scope",
        "forbidden_scope",
        "forbidden",
        "forbidden",
        "forbidden",
      ]);
    });
  }));

test("Adapter owners cannot change an agent profile", () =>
  fixture(async (f) => {
    await telegram(f);
    const target = randomUUID();
    await f.admin`insert into public.participants(id,workspace_id,kind,role,display_name,handle) values(${target},${f.ws},'agent','member','Reviewer','reviewer')`;
    const outcome = await f.tenant(async (tx) => {
      await tx`select set_config('nech.auth_mode','adapter',true)`;
      return first(
        await tx`select outcome from private.admin_update_participant_profile_in_tx(${target},true,'changed',false,null,false,null,false,null,null)`,
      ).outcome;
    });
    expect([
      outcome,
      first(
        await f.admin`select handle from public.participants where id=${target}`,
      ).handle,
    ]).toEqual(["forbidden_admin", "reviewer"]);
  }));
