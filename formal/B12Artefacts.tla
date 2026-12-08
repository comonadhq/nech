-------------------- MODULE B12Artefacts --------------------
EXTENDS Naturals

CONSTANTS
  Workers,
  MaxAttempts

VARIABLES
  scanStatus,
  attempt,
  leaseToken,
  leaseExpired,
  workerToken,
  workerScanned,
  artefactRevoked,
  versionRevoked,
  memberActive,
  credActive,
  hasReadScope,
  hasCleanV1,
  initialBlobValid,
  blobHashValid,
  blobPurged,
  dlState

vars == <<
  scanStatus,
  attempt,
  leaseToken,
  leaseExpired,
  workerToken,
  workerScanned,
  artefactRevoked,
  versionRevoked,
  memberActive,
  credActive,
  hasReadScope,
  hasCleanV1,
  initialBlobValid,
  blobHashValid,
  blobPurged,
  dlState
>>

Statuses == {"pending", "scanning", "clean", "quarantined", "scan_failed"}
Terminal == {"clean", "quarantined", "scan_failed"}
Verdicts == {"clean", "quarantined", "scan_failed", "retry"}
ScannedVals == Verdicts \cup {"none"}
DownloadStates == {
  "idle",
  "resolved_latest",
  "resolved_v1",
  "served_latest",
  "served_v1",
  "failed_closed"
}

Init ==
  /\ scanStatus = "pending"
  /\ attempt = 0
  /\ leaseToken = 0
  /\ leaseExpired = FALSE
  /\ workerToken = [w \in Workers |-> 0]
  /\ workerScanned = [w \in Workers |-> "none"]
  /\ artefactRevoked = FALSE
  /\ versionRevoked = FALSE
  /\ memberActive = TRUE
  /\ credActive = TRUE
  /\ hasReadScope \in BOOLEAN
  /\ hasCleanV1 \in BOOLEAN
  /\ initialBlobValid \in BOOLEAN
  /\ blobHashValid = initialBlobValid
  /\ blobPurged = FALSE
  /\ dlState = "idle"

ClaimScan(w) ==
  /\ w \in Workers
  /\ scanStatus \in {"pending", "scanning"}
  /\ (scanStatus = "scanning" => leaseExpired)
  /\ IF attempt < MaxAttempts THEN
       /\ scanStatus' = "scanning"
       /\ attempt' = attempt + 1
       /\ leaseToken' = leaseToken + 1
       /\ leaseExpired' = FALSE
       /\ workerToken' = [workerToken EXCEPT ![w] = leaseToken + 1]
       /\ workerScanned' = [workerScanned EXCEPT ![w] = "none"]
     ELSE
       /\ scanStatus' = "scan_failed"
       /\ leaseExpired' = FALSE
       /\ UNCHANGED <<attempt, leaseToken, workerToken, workerScanned>>
  /\ UNCHANGED <<
       artefactRevoked, versionRevoked, memberActive, credActive, hasReadScope,
       hasCleanV1, initialBlobValid, blobHashValid, blobPurged, dlState
     >>

ExpireLease ==
  /\ scanStatus = "scanning"
  /\ ~leaseExpired
  /\ leaseExpired' = TRUE
  /\ UNCHANGED <<
       scanStatus, attempt, leaseToken, workerToken, workerScanned,
       artefactRevoked, versionRevoked, memberActive, credActive, hasReadScope,
       hasCleanV1, initialBlobValid, blobHashValid, blobPurged, dlState
     >>

WorkerScanBlob(w, rawVerdict) ==
  /\ w \in Workers
  /\ rawVerdict \in Verdicts
  /\ workerToken[w] > 0
  /\ workerScanned[w] = "none"
  /\ LET effective == IF (blobPurged \/ ~blobHashValid) THEN "scan_failed" ELSE rawVerdict
     IN workerScanned' = [workerScanned EXCEPT ![w] = effective]
  /\ UNCHANGED <<
       scanStatus, attempt, leaseToken, leaseExpired, workerToken,
       artefactRevoked, versionRevoked, memberActive, credActive, hasReadScope,
       hasCleanV1, initialBlobValid, blobHashValid, blobPurged, dlState
     >>

CompleteScan(w) ==
  /\ w \in Workers
  /\ workerToken[w] > 0
  /\ workerScanned[w] # "none"
  /\ IF scanStatus # "scanning" \/ workerToken[w] # leaseToken THEN
       /\ workerToken' = [workerToken EXCEPT ![w] = 0]
       /\ workerScanned' = [workerScanned EXCEPT ![w] = "none"]
       /\ UNCHANGED <<
            scanStatus, attempt, leaseToken, leaseExpired,
            artefactRevoked, versionRevoked, memberActive, credActive, hasReadScope,
            hasCleanV1, initialBlobValid, blobHashValid, blobPurged, dlState
          >>
     ELSE
       /\ IF workerScanned[w] = "retry" /\ attempt < MaxAttempts THEN
            scanStatus' = "pending"
          ELSE IF workerScanned[w] = "retry" THEN
            scanStatus' = "scan_failed"
          ELSE
            scanStatus' = workerScanned[w]
       /\ leaseExpired' = FALSE
       /\ workerToken' = [workerToken EXCEPT ![w] = 0]
       /\ workerScanned' = [workerScanned EXCEPT ![w] = "none"]
       /\ UNCHANGED <<
            attempt, leaseToken,
            artefactRevoked, versionRevoked, memberActive, credActive, hasReadScope,
            hasCleanV1, initialBlobValid, blobHashValid, blobPurged, dlState
          >>

PurgeQuarantinedBlob ==
  /\ scanStatus = "quarantined"
  /\ ~blobPurged
  /\ blobPurged' = TRUE
  /\ UNCHANGED <<
       scanStatus, attempt, leaseToken, leaseExpired, workerToken, workerScanned,
       artefactRevoked, versionRevoked, memberActive, credActive, hasReadScope,
       hasCleanV1, initialBlobValid, blobHashValid, dlState
     >>

RevokeArtefact ==
  /\ ~artefactRevoked
  /\ artefactRevoked' = TRUE
  /\ UNCHANGED <<
       scanStatus, attempt, leaseToken, leaseExpired, workerToken, workerScanned,
       versionRevoked, memberActive, credActive, hasReadScope,
       hasCleanV1, initialBlobValid, blobHashValid, blobPurged, dlState
     >>

RevokeVersion ==
  /\ ~versionRevoked
  /\ versionRevoked' = TRUE
  /\ UNCHANGED <<
       scanStatus, attempt, leaseToken, leaseExpired, workerToken, workerScanned,
       artefactRevoked, memberActive, credActive, hasReadScope,
       hasCleanV1, initialBlobValid, blobHashValid, blobPurged, dlState
     >>

DeactivateMember ==
  /\ memberActive
  /\ memberActive' = FALSE
  /\ UNCHANGED <<
       scanStatus, attempt, leaseToken, leaseExpired, workerToken, workerScanned,
       artefactRevoked, versionRevoked, credActive, hasReadScope,
       hasCleanV1, initialBlobValid, blobHashValid, blobPurged, dlState
     >>

RevokeCredential ==
  /\ credActive
  /\ credActive' = FALSE
  /\ UNCHANGED <<
       scanStatus, attempt, leaseToken, leaseExpired, workerToken, workerScanned,
       artefactRevoked, versionRevoked, memberActive, hasReadScope,
       hasCleanV1, initialBlobValid, blobHashValid, blobPurged, dlState
     >>

CorruptBlob ==
  /\ ~blobPurged
  /\ blobHashValid
  /\ blobHashValid' = FALSE
  /\ UNCHANGED <<
       scanStatus, attempt, leaseToken, leaseExpired, workerToken, workerScanned,
       artefactRevoked, versionRevoked, memberActive, credActive, hasReadScope,
       hasCleanV1, initialBlobValid, blobPurged, dlState
     >>

ResolveDownloadLatest ==
  /\ dlState = "idle"
  /\ scanStatus = "clean"
  /\ ~artefactRevoked
  /\ ~versionRevoked
  /\ memberActive
  /\ credActive
  /\ hasReadScope
  /\ dlState' = "resolved_latest"
  /\ UNCHANGED <<
       scanStatus, attempt, leaseToken, leaseExpired, workerToken, workerScanned,
       artefactRevoked, versionRevoked, memberActive, credActive, hasReadScope,
       hasCleanV1, initialBlobValid, blobHashValid, blobPurged
     >>

ResolveDownloadExplicitV1 ==
  /\ dlState = "idle"
  /\ hasCleanV1
  /\ ~artefactRevoked
  /\ memberActive
  /\ credActive
  /\ hasReadScope
  /\ dlState' = "resolved_v1"
  /\ UNCHANGED <<
       scanStatus, attempt, leaseToken, leaseExpired, workerToken, workerScanned,
       artefactRevoked, versionRevoked, memberActive, credActive, hasReadScope,
       hasCleanV1, initialBlobValid, blobHashValid, blobPurged
     >>

ServeDownloadLatest ==
  /\ dlState = "resolved_latest"
  /\ IF ~blobPurged /\ blobHashValid THEN
       dlState' = "served_latest"
     ELSE
       dlState' = "failed_closed"
  /\ UNCHANGED <<
       scanStatus, attempt, leaseToken, leaseExpired, workerToken, workerScanned,
       artefactRevoked, versionRevoked, memberActive, credActive, hasReadScope,
       hasCleanV1, initialBlobValid, blobHashValid, blobPurged
     >>

ServeDownloadExplicitV1 ==
  /\ dlState = "resolved_v1"
  /\ dlState' = "served_v1"
  /\ UNCHANGED <<
       scanStatus, attempt, leaseToken, leaseExpired, workerToken, workerScanned,
       artefactRevoked, versionRevoked, memberActive, credActive, hasReadScope,
       hasCleanV1, initialBlobValid, blobHashValid, blobPurged
     >>

ResetDownload ==
  /\ dlState \in {"served_latest", "served_v1", "failed_closed"}
  /\ dlState' = "idle"
  /\ UNCHANGED <<
       scanStatus, attempt, leaseToken, leaseExpired, workerToken, workerScanned,
       artefactRevoked, versionRevoked, memberActive, credActive, hasReadScope,
       hasCleanV1, initialBlobValid, blobHashValid, blobPurged
     >>

StutterDone ==
  /\ scanStatus \in Terminal
  /\ (scanStatus = "quarantined" => blobPurged)
  /\ dlState = "idle"
  /\ UNCHANGED vars

Next ==
  \/ \E w \in Workers : ClaimScan(w)
  \/ ExpireLease
  \/ \E w \in Workers, v \in Verdicts : WorkerScanBlob(w, v)
  \/ \E w \in Workers : CompleteScan(w)
  \/ PurgeQuarantinedBlob
  \/ RevokeArtefact
  \/ RevokeVersion
  \/ DeactivateMember
  \/ RevokeCredential
  \/ CorruptBlob
  \/ ResolveDownloadLatest
  \/ ResolveDownloadExplicitV1
  \/ ServeDownloadLatest
  \/ ServeDownloadExplicitV1
  \/ ResetDownload
  \/ StutterDone

Fairness ==
  /\ WF_vars(ExpireLease)
  /\ \A w \in Workers : WF_vars(ClaimScan(w))
  /\ WF_vars(PurgeQuarantinedBlob)

Spec ==
  Init /\ [][Next]_vars /\ Fairness

TypeOK ==
  /\ scanStatus \in Statuses
  /\ attempt \in 0..MaxAttempts
  /\ leaseToken \in 0..MaxAttempts
  /\ leaseExpired \in BOOLEAN
  /\ workerToken \in [Workers -> 0..MaxAttempts]
  /\ workerScanned \in [Workers -> ScannedVals]
  /\ artefactRevoked \in BOOLEAN
  /\ versionRevoked \in BOOLEAN
  /\ memberActive \in BOOLEAN
  /\ credActive \in BOOLEAN
  /\ hasReadScope \in BOOLEAN
  /\ hasCleanV1 \in BOOLEAN
  /\ initialBlobValid \in BOOLEAN
  /\ blobHashValid \in BOOLEAN
  /\ blobPurged \in BOOLEAN
  /\ dlState \in DownloadStates

OnlyCleanDownloadable ==
  /\ (scanStatus = "clean") => initialBlobValid
  /\ (dlState \in {"resolved_latest", "served_latest"}) => (scanStatus = "clean" /\ initialBlobValid)
  /\ (dlState \in {"resolved_v1", "served_v1"}) => hasCleanV1

QuarantinePurgeSafety ==
  blobPurged => (scanStatus = "quarantined")

AttemptBoundsInv ==
  /\ attempt \in 0..MaxAttempts
  /\ leaseToken = attempt
  /\ \A w \in Workers : workerToken[w] <= leaseToken
  /\ \A w \in Workers : (workerToken[w] = 0) => (workerScanned[w] = "none")

InstantRevocation ==
  [][
    /\ (dlState' = "resolved_latest" /\ dlState # "resolved_latest") =>
         (~artefactRevoked /\ ~versionRevoked /\ memberActive /\ credActive /\ hasReadScope /\ scanStatus = "clean")
    /\ (dlState' = "resolved_v1" /\ dlState # "resolved_v1") =>
         (hasCleanV1 /\ ~artefactRevoked /\ memberActive /\ credActive /\ hasReadScope)
    /\ (dlState' = "served_latest" /\ dlState # "served_latest") =>
         (scanStatus = "clean" /\ ~blobPurged /\ blobHashValid)
  ]_vars

StaleLeaseCannotCommit ==
  [][
    (scanStatus' # scanStatus /\ leaseToken' = leaseToken /\
     ~(workerToken' = workerToken /\ attempt = MaxAttempts /\ scanStatus' = "scan_failed" /\
       (scanStatus = "pending" \/ (scanStatus = "scanning" /\ leaseExpired)))) =>
      (scanStatus = "scanning" /\
       \E w \in Workers : workerToken[w] = leaseToken /\ workerToken'[w] = 0)
  ]_vars

CleanAndQuarantinedAbsorbing ==
  [][(scanStatus \in Terminal) => (scanStatus' = scanStatus)]_vars

RevocationIrreversible ==
  [][(artefactRevoked => artefactRevoked') /\ (versionRevoked => versionRevoked')]_vars

PurgeIrreversible ==
  [][blobPurged => blobPurged']_vars

ScanTerminates ==
  <>(scanStatus \in Terminal)

QuarantinedEventuallyPurged ==
  (scanStatus = "quarantined") ~> blobPurged

=============================================================================
