import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ParticipantAvatar } from "../src";

describe("ParticipantAvatar dual-layer rendering and guest masking", () => {
  test("[control:ce-avatar-human] renders circular warm monograms with Unicode initials for members and neutral circle for guests", () => {
    const memberHtml = renderToStaticMarkup(
      <ParticipantAvatar
        participantId="p-alice"
        displayName="Álvaro José"
        senderKind="human"
        surface="member"
      />,
    );
    expect(memberHtml).toContain('aria-hidden="true"');
    expect(memberHtml).toContain('data-avatar-variant="human"');
    expect(memberHtml).toContain('data-avatar-shape="circle"');
    expect(memberHtml).toContain("ÁJ");
    expect(memberHtml).toContain("rounded-full");
    expect(memberHtml).not.toContain('data-avatar-tone="guest_neutral"');

    const guestHtml = renderToStaticMarkup(
      <ParticipantAvatar
        participantId="p-alice"
        displayName="Álvaro José"
        senderKind="human"
        surface="guest"
      />,
    );
    expect(guestHtml).toContain('data-avatar-tone="guest_neutral"');
    expect(guestHtml).toContain("bg-surface-subtle");
    expect(guestHtml).toContain("ÁJ");
  });

  test("each person in a list has the same clear ground, and a large circle keeps its colour", () => {
    const groundOf = (displayName: string, size: "sign" | "row" | "md") =>
      renderToStaticMarkup(
        <ParticipantAvatar
          displayName={displayName}
          participantId={displayName}
          senderKind="human"
          size={size}
        />,
      ).match(/ (bg-[a-z-]+)/)?.[1];
    const people = ["Maya Ortiz", "Tom Reed", "Priya Shah", "Dana Reed"];
    for (const size of ["sign", "row"] as const)
      expect(people.map((name) => groundOf(name, size))).toEqual(
        people.map(() => "bg-person"),
      );
    expect(people.map((name) => groundOf(name, "md"))).not.toContain(
      "bg-person",
    );
  });

  test("[control:ce-avatar-external] renders circular neutral Globe for external contacts", () => {
    const html = renderToStaticMarkup(
      <ParticipantAvatar
        participantId="p-ext"
        displayName="Partner Bot"
        senderKind="external_contact"
      />,
    );
    expect(html).toContain('data-avatar-variant="external_contact"');
    expect(html).toContain('data-avatar-shape="circle"');
    expect(html).toContain("bg-surface-subtle");
    expect(html).not.toContain("data-harness-icon=");
  });

  test("[control:ce-avatar-agent-layers] renders rounded-square brand tile, deduplicates corner pip, promotes catalog harness over custom, suppresses custom label pips, and masks guests", () => {
    const dualLayer = renderToStaticMarkup(
      <ParticipantAvatar
        participantId="p-cocode"
        displayName="CoCode"
        senderKind="agent"
        primaryProvider="cocode"
        senderHarness="Google Antigravity"
      />,
    );
    expect(dualLayer).toContain('data-avatar-variant="agent"');
    expect(dualLayer).toContain('data-avatar-shape="rounded_square"');
    expect(dualLayer).toContain('data-avatar-base-icon="cocode"');
    expect(dualLayer).toContain('data-avatar-corner-icon="antigravity"');
    expect(dualLayer).toContain('data-avatar-corner-badge="antigravity"');
    expect(dualLayer).toContain('data-harness-icon="cocode"');
    expect(dualLayer).toContain('data-harness-icon="antigravity"');

    const deduped = renderToStaticMarkup(
      <ParticipantAvatar
        participantId="p-claude"
        displayName="Claude"
        senderKind="agent"
        primaryProvider="claude-code"
        senderHarness="Claude Code"
      />,
    );
    expect(deduped).toContain('data-avatar-base-icon="claude-code"');
    expect(deduped).not.toContain("data-avatar-corner-badge=");

    const promoted = renderToStaticMarkup(
      <ParticipantAvatar
        participantId="p-legacy"
        displayName="CoCode"
        senderKind="agent"
        primaryProvider="custom"
        senderHarness="Google Antigravity"
      />,
    );
    expect(promoted).toContain('data-avatar-base-icon="antigravity"');
    expect(promoted).not.toContain("data-avatar-corner-badge=");

    const customLabelSuppressed = renderToStaticMarkup(
      <ParticipantAvatar
        participantId="p-cocode"
        displayName="CoCode"
        senderKind="agent"
        primaryProvider="cocode"
        senderHarness="My Internal Runner"
      />,
    );
    expect(customLabelSuppressed).toContain('data-avatar-base-icon="cocode"');
    expect(customLabelSuppressed).not.toContain("data-avatar-corner-badge=");

    const genericAgent = renderToStaticMarkup(
      <ParticipantAvatar
        participantId="p-bot"
        displayName="Custom Bot"
        senderKind="agent"
        primaryProvider="custom"
        senderHarness="My Internal Runner"
      />,
    );
    expect(genericAgent).toContain('data-avatar-base-icon="bot"');
    expect(genericAgent).not.toContain("data-harness-icon=");

    const genericService = renderToStaticMarkup(
      <ParticipantAvatar
        participantId="p-svc"
        displayName="Billing Service"
        senderKind="service"
        primaryProvider={null}
        senderHarness={null}
      />,
    );
    expect(genericService).toContain('data-avatar-base-icon="cog"');
    expect(genericService).not.toContain("data-harness-icon=");

    const guestMaskedAgent = renderToStaticMarkup(
      <ParticipantAvatar
        participantId="p-cocode"
        displayName="CoCode"
        senderKind="agent"
        primaryProvider="cocode"
        senderHarness="Google Antigravity"
        surface="guest"
      />,
    );
    expect(guestMaskedAgent).toContain('data-avatar-surface="guest"');
    expect(guestMaskedAgent).toContain('data-avatar-base-icon="bot"');
    expect(guestMaskedAgent).not.toContain("data-harness-icon=");
    expect(guestMaskedAgent).not.toContain("data-avatar-corner-badge=");
    expect(guestMaskedAgent).not.toContain("style=");
  });
});
