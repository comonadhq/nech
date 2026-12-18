"use client";
import { useRef, useState } from "react";
import type {
  GetRetentionResponseDto,
  ListWorkspaceExportsResponseDto,
} from "@nech/contracts/schemas";
import {
  Alert,
  Button,
  Input,
  Label,
  Tabs,
  TabsList,
  TabsTab,
  TabsPanel,
} from "@nech/ui";
import { ChannelAuditPanel } from "./channel-audit-panel";
import {
  complianceRequest,
  parseRetentionUpdate,
  parseExportReceipt,
  parseExports,
  parseDeletion,
  retentionBound,
} from "../lib/compliance-model";

const windows: readonly (keyof Pick<
  GetRetentionResponseDto,
  | "revokedBlobRetentionDays"
  | "deletedMessageRetentionDays"
  | "aiUsageRetentionDays"
  | "auditRetentionDays"
>)[] = [
  "revokedBlobRetentionDays",
  "deletedMessageRetentionDays",
  "aiUsageRetentionDays",
  "auditRetentionDays",
];
export function ActivityClient({
  workspaceSlug,
  viewerParticipantId,
  retention,
  initialExports,
  initialTab,
  auditQuery,
}: {
  workspaceSlug: string;
  viewerParticipantId: string;
  retention: GetRetentionResponseDto;
  initialExports: ListWorkspaceExportsResponseDto;
  initialTab: string;
  auditQuery: string;
}) {
  const [draft, setDraft] = useState<Record<string, string>>(() =>
    Object.fromEntries(windows.map((k) => [k, String(retention[k])])),
  );
  const [exports, setExports] = useState(initialExports.exports);
  const [deletion, setDeletion] = useState(retention.deletionDueAt);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const key = useRef<string | null>(null);
  const base =
    "/api/workspaces/" + encodeURIComponent(workspaceSlug) + "/compliance";
  const send = (method: string, body: unknown) => ({
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  async function action(run: () => Promise<void>) {
    setBusy(true);
    setNotice("");
    setError("");
    try {
      await run();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Request failed");
    } finally {
      setBusy(false);
    }
  }
  async function refresh() {
    setExports(
      (await complianceRequest(base + "/exports", parseExports)).exports,
    );
  }
  async function save() {
    const values: Record<string, number> = {};
    for (const k of windows) {
      const bound = retentionBound(retention.bounds[k]);
      const value = Number(draft[k]);
      if (
        !bound ||
        !Number.isSafeInteger(value) ||
        value < bound.min ||
        value > bound.max
      )
        throw Error("Invalid retention window: " + k);
      values[k] = value;
    }
    await complianceRequest(
      base + "/retention",
      parseRetentionUpdate,
      send("PATCH", values),
    );
    setNotice("Retention saved.");
  }
  async function create() {
    key.current ??= crypto.randomUUID();
    await complianceRequest(
      base + "/exports",
      parseExportReceipt,
      send("POST", { idempotencyKey: key.current }),
    );
    key.current = null;
    await refresh();
  }
  async function changeDeletion() {
    const receipt = await complianceRequest(
      base + "/deletion",
      parseDeletion,
      deletion ? { method: "DELETE" } : send("POST", {}),
    );
    setDeletion(receipt.deletionDueAt);
    setConfirm(false);
  }
  return (
    <main className="space-y-4 p-6">
      <h1 className="text-2xl font-semibold">Activity</h1>
      <Tabs defaultValue={initialTab}>
        <TabsList aria-label="Activity views">
          {["Audit", "Retention", "Exports", "Deletion"].map((label) => (
            <TabsTab key={label} value={label.toLowerCase()}>
              {label}
            </TabsTab>
          ))}
        </TabsList>
        <TabsPanel value="audit">
          <ChannelAuditPanel
            workspaceSlug={workspaceSlug}
            initialQuery={auditQuery}
          />
        </TabsPanel>
        <TabsPanel value="retention" className="space-y-3">
          <p>Plan: {retention.plan}</p>
          {windows.map((k) => {
            const b = retentionBound(retention.bounds[k]);
            return (
              <Label key={k}>
                {k} ({b?.min} to {b?.max} days)
                <Input
                  type="number"
                  min={b?.min}
                  max={b?.max}
                  value={draft[k] ?? ""}
                  onChange={(e) => setDraft({ ...draft, [k]: e.target.value })}
                />
              </Label>
            );
          })}
          <Button disabled={busy} onClick={() => void action(save)}>
            Save retention
          </Button>
        </TabsPanel>
        <TabsPanel value="exports" className="space-y-3">
          <Button disabled={busy} onClick={() => void action(create)}>
            Create export
          </Button>
          <Button disabled={busy} onClick={() => void action(refresh)}>
            Refresh exports
          </Button>
          {exports.map((row) => (
            <section key={row.exportId}>
              <h2>{row.status}</h2>
              <p>
                Created {row.createdAt}. Expires {row.expiresAt ?? "pending"}.
              </p>
              <p>SHA-256 {row.sha256 ?? "pending"}</p>
              <p>Binaries truncated: {String(row.binariesTruncated)}</p>
              {row.status === "ready" &&
                (row.requestedByParticipantId === viewerParticipantId ? (
                  <Button
                    render={
                      <a
                        href={base + "/exports/" + row.exportId + "/download"}
                        download
                      />
                    }
                  >
                    Download ZIP
                  </Button>
                ) : (
                  <p>Only the requesting admin can download this archive.</p>
                ))}
            </section>
          ))}
        </TabsPanel>
        <TabsPanel value="deletion" className="space-y-3">
          <p>
            {deletion
              ? "Deletion due " +
                deletion +
                " (" +
                Math.max(
                  0,
                  Math.ceil((Date.parse(deletion) - Date.now()) / 86400000),
                ) +
                " days remaining)."
              : "No deletion scheduled."}
          </p>
          {retention.viewerIsOwner ? (
            deletion || confirm ? (
              <>
                <Button
                  disabled={busy}
                  onClick={() => void action(changeDeletion)}
                >
                  {deletion ? "Cancel deletion" : "Confirm deletion"}
                </Button>
                {confirm && (
                  <Button onClick={() => setConfirm(false)}>
                    Keep workspace
                  </Button>
                )}
              </>
            ) : (
              <Button onClick={() => setConfirm(true)}>
                Schedule deletion
              </Button>
            )
          ) : (
            <p>Only the workspace owner can change deletion.</p>
          )}
        </TabsPanel>
      </Tabs>
      {error && <Alert tone="danger">{error}</Alert>}
      {notice && <Alert tone="info">{notice}</Alert>}
    </main>
  );
}
