---- MODULE MessageSenderHarness ----
EXTENDS Naturals

Principals == {"machine_agent", "machine_service", "human", "external_contact"}
MachinePrincipals == {"machine_agent", "machine_service"}
ReadSurfaces == {"member_feed", "member_oversight", "guest_view"}
HarnessInputs == {
  "none", "catalog_alias", "catalog_canonical", "custom_valid",
  "invalid_control", "invalid_blank"
}
StoredHarnesses == {"none", "catalog_canonical", "custom_valid"}
MessageKinds == {"message", "event"}
MessageStates == {"absent", "live", "deleted", "purged"}
IconModes == {"brand", "generic"}

VARIABLES
  msgState,
  msgKind,
  authorPrincipal,
  storedHarness,
  idempKeyUsed,
  idempHashVersion,
  idempHarness,
  contactQuotaCharged,
  sequenceCounter,
  lastSendOutcome,
  lastSendHarness,
  lastEditAttempt,
  readSurface,
  readHarness,
  readPrimaryProvider,
  readIconMode,
  tenantDirectSelectAllowed

storage == <<msgState, msgKind, authorPrincipal, storedHarness>>
idempotency == <<idempKeyUsed, idempHashVersion, idempHarness>>
counters == <<contactQuotaCharged, sequenceCounter, lastSendOutcome, lastSendHarness, lastEditAttempt>>
projection == <<readSurface, readHarness, readPrimaryProvider, readIconMode, tenantDirectSelectAllowed>>
vars == <<storage, idempotency, counters, projection>>

Canonicalize(h) ==
  CASE h = "none" -> "none"
    [] h \in {"catalog_alias", "catalog_canonical"} -> "catalog_canonical"
    [] h = "custom_valid" -> "custom_valid"
    [] OTHER -> "invalid"

IsValidInput(h) ==
  h \in {"none", "catalog_alias", "catalog_canonical", "custom_valid"}

TypeOK ==
  /\ msgState \in MessageStates
  /\ msgKind \in MessageKinds
  /\ authorPrincipal \in Principals \cup {"none"}
  /\ storedHarness \in StoredHarnesses
  /\ idempKeyUsed \in BOOLEAN
  /\ idempHashVersion \in {0, 4, 5}
  /\ idempHarness \in StoredHarnesses
  /\ contactQuotaCharged \in 0..2
  /\ sequenceCounter \in 0..2
  /\ lastSendOutcome \in {"idle", "appended", "replayed", "rejected_invalid", "rejected_conflict"}
  /\ lastSendHarness \in StoredHarnesses
  /\ lastEditAttempt \in {"none", "kept", "rejected"}
  /\ readSurface \in ReadSurfaces \cup {"none"}
  /\ readHarness \in StoredHarnesses
  /\ readPrimaryProvider \in {"none", "catalog_canonical"}
  /\ readIconMode \in IconModes
  /\ tenantDirectSelectAllowed \in BOOLEAN

Init ==
  /\ msgState = "absent"
  /\ msgKind = "message"
  /\ authorPrincipal = "none"
  /\ storedHarness = "none"
  /\ idempKeyUsed = FALSE
  /\ idempHashVersion = 0
  /\ idempHarness = "none"
  /\ contactQuotaCharged = 0
  /\ sequenceCounter = 0
  /\ lastSendOutcome = "idle"
  /\ lastSendHarness = "none"
  /\ lastEditAttempt = "none"
  /\ readSurface = "none"
  /\ readHarness = "none"
  /\ readPrimaryProvider = "none"
  /\ readIconMode = "generic"
  /\ tenantDirectSelectAllowed = FALSE

SendMessage(p, k, h, retry) ==
  LET canon == Canonicalize(h)
      hashVer == IF canon = "none" THEN 4 ELSE 5
  IN /\ sequenceCounter < 2
     /\ contactQuotaCharged < 2
     /\ IF ~IsValidInput(h) \/ (canon # "none" /\ ~(p \in MachinePrincipals /\ k = "message"))
        THEN /\ lastSendOutcome' = "rejected_invalid"
             /\ contactQuotaCharged' = contactQuotaCharged
             /\ sequenceCounter' = sequenceCounter
             /\ UNCHANGED <<storage, idempotency, lastSendHarness, lastEditAttempt, projection>>
        ELSE IF retry /\ idempKeyUsed
             THEN IF idempHashVersion = hashVer /\ idempHarness = canon
                  THEN /\ lastSendOutcome' = "replayed"
                       /\ sequenceCounter' = sequenceCounter
                       /\ lastSendHarness' = canon
                       /\ UNCHANGED <<storage, idempotency, contactQuotaCharged, lastEditAttempt, projection>>
                  ELSE /\ lastSendOutcome' = "rejected_conflict"
                       /\ sequenceCounter' = sequenceCounter
                       /\ lastSendHarness' = canon
                       /\ UNCHANGED <<storage, idempotency, contactQuotaCharged, lastEditAttempt, projection>>
             ELSE /\ ~retry
                  /\ msgState = "absent"
                  /\ msgState' = "live"
                  /\ msgKind' = k
                  /\ authorPrincipal' = p
                  /\ storedHarness' = canon
                  /\ idempKeyUsed' = TRUE
                  /\ idempHashVersion' = IF canon = "none" THEN 4 ELSE 5
                  /\ idempHarness' = canon
                  /\ contactQuotaCharged' =
                       IF p = "external_contact" THEN contactQuotaCharged + 1 ELSE contactQuotaCharged
                  /\ sequenceCounter' = sequenceCounter + 1
                  /\ lastSendOutcome' = "appended"
                  /\ lastSendHarness' = canon
                  /\ UNCHANGED <<lastEditAttempt, projection>>

EditMessage(newH) ==
  /\ msgState = "live"
  /\ IF newH = storedHarness
     THEN /\ storedHarness' = storedHarness
          /\ lastEditAttempt' = "kept"
     ELSE /\ storedHarness' = storedHarness
          /\ lastEditAttempt' = "rejected"
  /\ UNCHANGED <<msgState, msgKind, authorPrincipal, idempotency, contactQuotaCharged, sequenceCounter, lastSendOutcome, lastSendHarness, projection>>

DeleteMessage ==
  /\ msgState = "live"
  /\ msgState' = "deleted"
  /\ readSurface' = "none"
  /\ readHarness' = "none"
  /\ readPrimaryProvider' = "none"
  /\ readIconMode' = "generic"
  /\ UNCHANGED <<msgKind, authorPrincipal, storedHarness, idempotency, counters, tenantDirectSelectAllowed>>

PurgeMessage ==
  /\ msgState = "deleted"
  /\ msgState' = "purged"
  /\ storedHarness' = "none"
  /\ readSurface' = "none"
  /\ readHarness' = "none"
  /\ readPrimaryProvider' = "none"
  /\ readIconMode' = "generic"
  /\ UNCHANGED <<msgKind, authorPrincipal, idempotency, counters, tenantDirectSelectAllowed>>

ReadMessage(s) ==
  /\ msgState # "absent"
  /\ readSurface' = s
  /\ readHarness' =
       IF s # "guest_view" /\ msgState = "live" THEN storedHarness ELSE "none"
  /\ readPrimaryProvider' =
       IF s # "guest_view" THEN "catalog_canonical" ELSE "none"
  /\ readIconMode' =
       IF s # "guest_view" THEN "brand" ELSE "generic"
  /\ UNCHANGED <<storage, idempotency, counters, tenantDirectSelectAllowed>>

Next ==
  \/ \E p \in Principals, k \in MessageKinds, h \in HarnessInputs, r \in BOOLEAN :
       SendMessage(p, k, h, r)
  \/ \E h \in StoredHarnesses :
       EditMessage(h)
  \/ DeleteMessage
  \/ PurgeMessage
  \/ \E s \in ReadSurfaces :
       ReadMessage(s)

Spec == Init /\ [][Next]_vars

HarnessNormalized ==
  /\ storedHarness \in StoredHarnesses
  /\ (msgState # "absent" /\ msgKind # "message" => storedHarness = "none")

SenderAuthorized ==
  /\ (storedHarness # "none" => authorPrincipal \in MachinePrincipals /\ msgKind = "message")
  /\ (msgState = "absent" => contactQuotaCharged = 0 /\ sequenceCounter = 0)

IdempotencyStrict ==
  /\ (idempKeyUsed => idempHashVersion = IF idempHarness = "none" THEN 4 ELSE 5)
  /\ (lastSendOutcome = "replayed" => sequenceCounter = 1 /\ lastSendHarness = idempHarness)
  /\ (lastSendOutcome = "rejected_conflict" => sequenceCounter = 1 /\ lastSendHarness # idempHarness)

LifecycleMonotonic ==
  /\ (msgState = "purged" => storedHarness = "none")
  /\ (msgState \in {"live", "deleted"} => storedHarness = idempHarness)

GuestAndTombstoneMasked ==
  /\ ~tenantDirectSelectAllowed
  /\ (readSurface = "guest_view" =>
        readHarness = "none" /\ readPrimaryProvider = "none" /\ readIconMode = "generic")
  /\ (readSurface # "none" /\ msgState \in {"deleted", "purged"} => readHarness = "none")

MessageSenderHarnessSafety ==
  /\ HarnessNormalized
  /\ SenderAuthorized
  /\ IdempotencyStrict
  /\ LifecycleMonotonic
  /\ GuestAndTombstoneMasked
====
