---- MODULE ChatExperienceAndAvatars ----
EXTENDS Naturals

Surfaces == {"member", "guest"}
MsgProviders == {"custom", "claude", "codex"}
MsgHarnesses == {"none", "claude", "codex", "custom_label"}
AvatarBases == {"generic_bot", "claude", "codex"}
AvatarCorners == {"none", "claude", "codex"}
IconModes == {"brand", "monochrome"}

ConnProviders == {"custom", "cocode", "chatgpt"}
InboundSecrets == {"none", "active", "expired"}
ProviderActors == {"owner", "owning_member", "other_member", "machine"}

McpClientInfos == {"none", "catalog", "custom", "invalid"}
McpPrincipals == {"machine", "human", "guest"}
McpTransports == {"stateful_mcp", "stateless_mcp", "rest"}
McpInputs == {"omitted", "explicit_valid", "explicit_blank"}

LinkKinds == {"none", "bare_safe", "explicit_deceptive", "markdown_preview"}
ObsKinds == {"idle", "mcp", "provider", "read", "link"}

VARIABLES
  mcpState,
  initialMcpClientInfo,
  mcpClientInfo,
  connStatus,
  targetParticipantActive,
  connIsContact,
  connInboundSecret,
  connProvider,
  obsKind,
  lastMcpPrincipal,
  lastMcpTransport,
  lastMcpInput,
  mcpOutcome,
  mcpHashVer,
  prevProvider,
  lastProviderActor,
  lastProviderOutcome,
  lastAuditIncremented,
  connCredsActive,
  connRealtimeDropped,
  readSurface,
  readAvatarBase,
  readAvatarCorner,
  readIconMode,
  readReplyHarness,
  linkKind,
  linkHostPreserved,
  linkHasHostHint,
  previewHasMarkdownOrUuid

persistentVars == <<
  mcpState, initialMcpClientInfo, mcpClientInfo,
  connStatus, targetParticipantActive, connIsContact, connInboundSecret, connProvider
>>
mcpObs == <<lastMcpPrincipal, lastMcpTransport, lastMcpInput, mcpOutcome, mcpHashVer>>
provObs == <<prevProvider, lastProviderActor, lastProviderOutcome, lastAuditIncremented, connCredsActive, connRealtimeDropped>>
readObs == <<readSurface, readAvatarBase, readAvatarCorner, readIconMode, readReplyHarness>>
linkObs == <<linkKind, linkHostPreserved, linkHasHostHint, previewHasMarkdownOrUuid>>
vars == <<persistentVars, obsKind, mcpObs, provObs, readObs, linkObs>>

ResetMcpObs ==
  /\ lastMcpPrincipal' = "none"
  /\ lastMcpTransport' = "none"
  /\ lastMcpInput' = "none"
  /\ mcpOutcome' = "idle"
  /\ mcpHashVer' = 0

ResetProvObs ==
  /\ prevProvider' = connProvider
  /\ lastProviderActor' = "none"
  /\ lastProviderOutcome' = "idle"
  /\ lastAuditIncremented' = FALSE
  /\ connCredsActive' = TRUE
  /\ connRealtimeDropped' = FALSE

ResetReadObs ==
  /\ readSurface' = "none"
  /\ readAvatarBase' = "generic_bot"
  /\ readAvatarCorner' = "none"
  /\ readIconMode' = "monochrome"
  /\ readReplyHarness' = "none"

ResetLinkObs ==
  /\ linkKind' = "none"
  /\ linkHostPreserved' = TRUE
  /\ linkHasHostHint' = FALSE
  /\ previewHasMarkdownOrUuid' = FALSE

TypeOK ==
  /\ mcpState \in {"closed", "open"}
  /\ initialMcpClientInfo \in McpClientInfos
  /\ mcpClientInfo \in McpClientInfos
  /\ connStatus \in {"active", "revoked"}
  /\ targetParticipantActive \in BOOLEAN
  /\ connIsContact \in BOOLEAN
  /\ connInboundSecret \in InboundSecrets
  /\ connProvider \in ConnProviders
  /\ obsKind \in ObsKinds
  /\ lastMcpPrincipal \in McpPrincipals \cup {"none"}
  /\ lastMcpTransport \in McpTransports \cup {"none"}
  /\ lastMcpInput \in McpInputs \cup {"none"}
  /\ mcpOutcome \in {"idle", "none", "fallback_catalog", "explicit", "rejected"}
  /\ mcpHashVer \in {0, 4, 5}
  /\ prevProvider \in ConnProviders
  /\ lastProviderActor \in ProviderActors \cup {"none"}
  /\ lastProviderOutcome \in {"idle", "updated", "noop", "rejected_auth", "rejected_lock"}
  /\ lastAuditIncremented \in BOOLEAN
  /\ connCredsActive \in BOOLEAN
  /\ connRealtimeDropped \in BOOLEAN
  /\ readSurface \in Surfaces \cup {"none"}
  /\ readAvatarBase \in AvatarBases
  /\ readAvatarCorner \in AvatarCorners
  /\ readIconMode \in IconModes
  /\ readReplyHarness \in MsgHarnesses
  /\ linkKind \in LinkKinds
  /\ linkHostPreserved \in BOOLEAN
  /\ linkHasHostHint \in BOOLEAN
  /\ previewHasMarkdownOrUuid \in BOOLEAN

Init ==
  /\ mcpState = "closed"
  /\ initialMcpClientInfo = "none"
  /\ mcpClientInfo = "none"
  /\ connStatus \in {"active", "revoked"}
  /\ targetParticipantActive \in BOOLEAN
  /\ connIsContact \in BOOLEAN
  /\ connInboundSecret \in InboundSecrets
  /\ connProvider \in {"custom", "chatgpt"}
  /\ obsKind = "idle"
  /\ lastMcpPrincipal = "none"
  /\ lastMcpTransport = "none"
  /\ lastMcpInput = "none"
  /\ mcpOutcome = "idle"
  /\ mcpHashVer = 0
  /\ prevProvider = connProvider
  /\ lastProviderActor = "none"
  /\ lastProviderOutcome = "idle"
  /\ lastAuditIncremented = FALSE
  /\ connCredsActive = TRUE
  /\ connRealtimeDropped = FALSE
  /\ readSurface = "none"
  /\ readAvatarBase = "generic_bot"
  /\ readAvatarCorner = "none"
  /\ readIconMode = "monochrome"
  /\ readReplyHarness = "none"
  /\ linkKind = "none"
  /\ linkHostPreserved = TRUE
  /\ linkHasHostHint = FALSE
  /\ previewHasMarkdownOrUuid = FALSE

OpenMcpSession(info) ==
  /\ IF mcpState = "closed"
     THEN /\ mcpState' = "open"
          /\ initialMcpClientInfo' = info
          /\ mcpClientInfo' = info
     ELSE /\ mcpState' = "open"
          /\ initialMcpClientInfo' = initialMcpClientInfo
          /\ mcpClientInfo' = mcpClientInfo
  /\ obsKind' = "idle"
  /\ ResetMcpObs
  /\ ResetProvObs
  /\ ResetReadObs
  /\ ResetLinkObs
  /\ UNCHANGED <<connStatus, targetParticipantActive, connIsContact, connInboundSecret, connProvider>>

SendMcpMessage(p, tr, inp) ==
  /\ obsKind' = "mcp"
  /\ lastMcpPrincipal' = p
  /\ lastMcpTransport' = tr
  /\ lastMcpInput' = inp
  /\ IF inp = "explicit_blank"
     THEN /\ mcpOutcome' = "rejected"
          /\ mcpHashVer' = 0
     ELSE IF inp = "explicit_valid"
     THEN IF p = "machine"
          THEN /\ mcpOutcome' = "explicit"
               /\ mcpHashVer' = 5
          ELSE /\ mcpOutcome' = "rejected"
               /\ mcpHashVer' = 0
     ELSE IF tr = "stateful_mcp" /\ mcpState = "open" /\ p = "machine" /\ mcpClientInfo = "catalog"
     THEN /\ mcpOutcome' = "fallback_catalog"
          /\ mcpHashVer' = 5
     ELSE /\ mcpOutcome' = "none"
          /\ mcpHashVer' = 4
  /\ ResetProvObs
  /\ ResetReadObs
  /\ ResetLinkObs
  /\ UNCHANGED persistentVars

UpdateConnectionProvider(actor, nextP) ==
  /\ obsKind' = "provider"
  /\ lastProviderActor' = actor
  /\ IF ~(actor \in {"owner", "owning_member"}) \/ connStatus # "active" \/ ~targetParticipantActive \/ connIsContact
     THEN /\ lastProviderOutcome' = "rejected_auth"
          /\ lastAuditIncremented' = FALSE
          /\ prevProvider' = connProvider
          /\ connProvider' = connProvider
     ELSE IF nextP = connProvider
     THEN /\ lastProviderOutcome' = "noop"
          /\ lastAuditIncremented' = FALSE
          /\ prevProvider' = connProvider
          /\ connProvider' = connProvider
     ELSE IF connInboundSecret = "active" /\ (connProvider = "chatgpt" \/ nextP = "chatgpt")
     THEN /\ lastProviderOutcome' = "rejected_lock"
          /\ lastAuditIncremented' = FALSE
          /\ prevProvider' = connProvider
          /\ connProvider' = connProvider
     ELSE /\ lastProviderOutcome' = "updated"
          /\ lastAuditIncremented' = TRUE
          /\ prevProvider' = connProvider
          /\ connProvider' = nextP
  /\ connCredsActive' = TRUE
  /\ connRealtimeDropped' = FALSE
  /\ ResetMcpObs
  /\ ResetReadObs
  /\ ResetLinkObs
  /\ UNCHANGED <<mcpState, initialMcpClientInfo, mcpClientInfo, connStatus, targetParticipantActive, connIsContact, connInboundSecret>>

ReadSurface(s, prov, har) ==
  LET catProv == IF prov \in {"claude", "codex"} THEN prov ELSE "none"
      catHar == IF har \in {"claude", "codex"} THEN har ELSE "none"
  IN /\ obsKind' = "read"
     /\ readSurface' = s
     /\ IF s = "guest"
        THEN /\ readAvatarBase' = "generic_bot"
             /\ readAvatarCorner' = "none"
             /\ readIconMode' = "monochrome"
             /\ readReplyHarness' = "none"
        ELSE /\ readAvatarBase' =
                  IF catProv # "none"
                  THEN catProv
                  ELSE IF catHar # "none" THEN catHar ELSE "generic_bot"
             /\ readAvatarCorner' =
                  IF catProv # "none" /\ catHar # "none" /\ catHar # catProv
                  THEN catHar
                  ELSE "none"
             /\ readIconMode' = "brand"
             /\ readReplyHarness' = har
     /\ ResetMcpObs
     /\ ResetProvObs
     /\ ResetLinkObs
     /\ UNCHANGED persistentVars

FormatLinkAndPreview(k) ==
  /\ obsKind' = "link"
  /\ linkKind' = k
  /\ linkHostPreserved' = TRUE
  /\ linkHasHostHint' = (k = "explicit_deceptive")
  /\ previewHasMarkdownOrUuid' = FALSE
  /\ ResetMcpObs
  /\ ResetProvObs
  /\ ResetReadObs
  /\ UNCHANGED persistentVars

Next ==
  \/ \E info \in McpClientInfos : OpenMcpSession(info)
  \/ \E p \in McpPrincipals, tr \in McpTransports, inp \in McpInputs : SendMcpMessage(p, tr, inp)
  \/ \E actor \in ProviderActors, nextP \in ConnProviders : UpdateConnectionProvider(actor, nextP)
  \/ \E s \in Surfaces, prov \in MsgProviders, har \in MsgHarnesses : ReadSurface(s, prov, har)
  \/ \E k \in {"bare_safe", "explicit_deceptive", "markdown_preview"} : FormatLinkAndPreview(k)

Spec == Init /\ [][Next]_vars

AvatarAndGuestIsolated ==
  /\ (readSurface = "guest" =>
        readAvatarBase = "generic_bot" /\
        readAvatarCorner = "none" /\
        readIconMode = "monochrome" /\
        readReplyHarness = "none")
  /\ (readSurface = "member" =>
        readAvatarCorner = "none" \/ readAvatarCorner # readAvatarBase)
  /\ (readSurface = "member" => readAvatarCorner # "custom_label")

ProviderUpdateAuthorized ==
  /\ connCredsActive
  /\ ~connRealtimeDropped
  /\ (lastProviderOutcome = "updated" =>
        lastProviderActor \in {"owner", "owning_member"} /\
        connStatus = "active" /\
        targetParticipantActive /\
        ~connIsContact /\
        prevProvider # connProvider /\
        lastAuditIncremented)
  /\ ((lastProviderOutcome = "updated" /\ connInboundSecret = "active") =>
        prevProvider # "chatgpt" /\ connProvider # "chatgpt")
  /\ (lastProviderOutcome = "noop" =>
        ~lastAuditIncremented /\ prevProvider = connProvider)

McpFallbackStrict ==
  /\ (mcpState = "open" => mcpClientInfo = initialMcpClientInfo)
  /\ (mcpOutcome = "fallback_catalog" =>
        mcpState = "open" /\
        mcpClientInfo = "catalog" /\
        mcpHashVer = 5 /\
        lastMcpPrincipal = "machine" /\
        lastMcpTransport = "stateful_mcp")
  /\ (mcpOutcome = "explicit" => mcpHashVer = 5 /\ lastMcpPrincipal = "machine")
  /\ (mcpOutcome = "none" => mcpHashVer = 4)
  /\ (lastMcpInput = "explicit_blank" => mcpOutcome = "rejected")

LinksAndPreviewsSafe ==
  /\ linkHostPreserved
  /\ (linkKind = "explicit_deceptive" => linkHasHostHint)
  /\ ~previewHasMarkdownOrUuid

ChatExperienceSafety ==
  /\ AvatarAndGuestIsolated
  /\ ProviderUpdateAuthorized
  /\ McpFallbackStrict
  /\ LinksAndPreviewsSafe
====
