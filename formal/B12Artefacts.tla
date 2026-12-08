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
  artefactRevoked,
  versionRevoked,
  memberActive,
  credActive,
  hasReadScope,
  blobIntact,
  blobPurged,
  hashMatches,
  nonCleanDownloadViolation,
  revokedDownloadViolation,
  staleCommitViolation,
  badPurgeViolation

vars == <<
  scanStatus,
  attempt,
  leaseToken,
  leaseExpired,
  workerToken,
  artefactRevoked,
  versionRevoked,
  memberActive,
  credActive,
  hasReadScope,
  blobIntact,
  blobPurged,
  hashMatches,
  nonCleanDownloadViolation,
  revokedDownloadViolation,
  staleCommitViolation,
  badPurgeViolation
>>

Statuses == {"pending", "scanning", "clean", "quarantined", "scan_failed"}
Terminal == {"clean", "quarantined", "scan_failed"}
Verdicts == {"clean", "quarantined", "scan_failed", "retry"}

Init ==
  /\ scanStatus = "pending"
  /\ attempt = 0
  /\ leaseToken = 0
  /\ leaseExpired = FALSE
  /\ workerToken = [w \in Workers |-> 0]
  /\ artefactRevoked = FALSE
  /\ versionRevoked = FALSE
  /\ memberActive = TRUE
  /\ credActive = TRUE
  /\ hasReadScope \in BOOLEAN
  /\ blobIntact = TRUE
  /\ blobPurged = FALSE
  /\ hashMatches \in BOOLEAN
  /\ nonCleanDownloadViolation = FALSE
  /\ revokedDownloadViolation = FALSE
  /\ staleCommitViolation = FALSE
  /\ badPurgeViolation = FALSE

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
     ELSE
       /\ scanStatus' = "scan_failed"
       /\ leaseExpired' = FALSE
       /\ UNCHANGED <<attempt, leaseToken, workerToken>>
  /\ UNCHANGED <<
       artefactRevoked, versionRevoked, memberActive, credActive, hasReadScope,
       blobIntact, blobPurged, hashMatches,
       nonCleanDownloadViolation, revokedDownloadViolation,
       staleCommitViolation, badPurgeViolation
     >>

ExpireLease ==
  /\ scanStatus = "scanning"
  /\ ~leaseExpired
  /\ leaseExpired' = TRUE
  /\ UNCHANGED <<
       scanStatus, attempt, leaseToken, workerToken,
       artefactRevoked, versionRevoked, memberActive, credActive, hasReadScope,
       blobIntact, blobPurged, hashMatches,
       nonCleanDownloadViolation, revokedDownloadViolation,
       staleCommitViolation, badPurgeViolation
     >>

CompleteScan(w, verdict) ==
  /\ w \in Workers
  /\ verdict \in Verdicts
  /\ workerToken[w] > 0
  /\ IF scanStatus # "scanning" \/ workerToken[w] # leaseToken THEN
       /\ workerToken' = [workerToken EXCEPT ![w] = 0]
       /\ UNCHANGED <<
            scanStatus, attempt, leaseToken, leaseExpired,
            artefactRevoked, versionRevoked, memberActive, credActive, hasReadScope,
            blobIntact, blobPurged, hashMatches,
            nonCleanDownloadViolation, revokedDownloadViolation,
            staleCommitViolation, badPurgeViolation
          >>
     ELSE
       /\ LET effectiveVerdict == IF ~hashMatches THEN "scan_failed" ELSE verdict
          IN IF effectiveVerdict = "retry" /\ attempt < MaxAttempts THEN
               scanStatus' = "pending"
             ELSE IF effectiveVerdict = "retry" THEN
               scanStatus' = "scan_failed"
             ELSE
               scanStatus' = effectiveVerdict
       /\ leaseExpired' = FALSE
       /\ workerToken' = [workerToken EXCEPT ![w] = 0]
       /\ staleCommitViolation' =
            (staleCommitViolation \/ (workerToken[w] # leaseToken) \/ (scanStatus # "scanning"))
       /\ UNCHANGED <<
            attempt, leaseToken,
            artefactRevoked, versionRevoked, memberActive, credActive, hasReadScope,
            blobIntact, blobPurged, hashMatches,
            nonCleanDownloadViolation, revokedDownloadViolation, badPurgeViolation
          >>

PurgeQuarantinedBlob ==
  /\ scanStatus = "quarantined"
  /\ ~blobPurged
  /\ blobPurged' = TRUE
  /\ blobIntact' = FALSE
  /\ badPurgeViolation' = (badPurgeViolation \/ (scanStatus # "quarantined"))
  /\ UNCHANGED <<
       scanStatus, attempt, leaseToken, leaseExpired, workerToken,
       artefactRevoked, versionRevoked, memberActive, credActive, hasReadScope,
       hashMatches, nonCleanDownloadViolation, revokedDownloadViolation,
       staleCommitViolation
     >>

RevokeArtefact ==
  /\ ~artefactRevoked
  /\ artefactRevoked' = TRUE
  /\ UNCHANGED <<
       scanStatus, attempt, leaseToken, leaseExpired, workerToken,
       versionRevoked, memberActive, credActive, hasReadScope,
       blobIntact, blobPurged, hashMatches,
       nonCleanDownloadViolation, revokedDownloadViolation,
       staleCommitViolation, badPurgeViolation
     >>

RevokeVersion ==
  /\ ~versionRevoked
  /\ versionRevoked' = TRUE
  /\ UNCHANGED <<
       scanStatus, attempt, leaseToken, leaseExpired, workerToken,
       artefactRevoked, memberActive, credActive, hasReadScope,
       blobIntact, blobPurged, hashMatches,
       nonCleanDownloadViolation, revokedDownloadViolation,
       staleCommitViolation, badPurgeViolation
     >>

DeactivateMember ==
  /\ memberActive
  /\ memberActive' = FALSE
  /\ UNCHANGED <<
       scanStatus, attempt, leaseToken, leaseExpired, workerToken,
       artefactRevoked, versionRevoked, credActive, hasReadScope,
       blobIntact, blobPurged, hashMatches,
       nonCleanDownloadViolation, revokedDownloadViolation,
       staleCommitViolation, badPurgeViolation
     >>

RevokeCredential ==
  /\ credActive
  /\ credActive' = FALSE
  /\ UNCHANGED <<
       scanStatus, attempt, leaseToken, leaseExpired, workerToken,
       artefactRevoked, versionRevoked, memberActive, hasReadScope,
       blobIntact, blobPurged, hashMatches,
       nonCleanDownloadViolation, revokedDownloadViolation,
       staleCommitViolation, badPurgeViolation
     >>

CorruptBlob ==
  /\ blobIntact
  /\ ~blobPurged
  /\ hashMatches
  /\ hashMatches' = FALSE
  /\ UNCHANGED <<
       scanStatus, attempt, leaseToken, leaseExpired, workerToken,
       artefactRevoked, versionRevoked, memberActive, credActive, hasReadScope,
       blobIntact, blobPurged,
       nonCleanDownloadViolation, revokedDownloadViolation,
       staleCommitViolation, badPurgeViolation
     >>

DownloadAttempt ==
  /\ scanStatus = "clean"
  /\ ~artefactRevoked
  /\ ~versionRevoked
  /\ memberActive
  /\ credActive
  /\ hasReadScope
  /\ blobIntact
  /\ ~blobPurged
  /\ hashMatches
  /\ nonCleanDownloadViolation' =
       (nonCleanDownloadViolation \/ (scanStatus # "clean"))
  /\ revokedDownloadViolation' =
       (revokedDownloadViolation \/ artefactRevoked \/ versionRevoked \/ ~memberActive \/ ~credActive \/ ~hasReadScope \/ ~blobIntact \/ blobPurged \/ ~hashMatches)
  /\ UNCHANGED <<
       scanStatus, attempt, leaseToken, leaseExpired, workerToken,
       artefactRevoked, versionRevoked, memberActive, credActive, hasReadScope,
       blobIntact, blobPurged, hashMatches,
       staleCommitViolation, badPurgeViolation
     >>

StutterDone ==
  /\ scanStatus \in Terminal
  /\ (scanStatus = "quarantined" => blobPurged)
  /\ UNCHANGED vars

Next ==
  \/ \E w \in Workers : ClaimScan(w)
  \/ ExpireLease
  \/ \E w \in Workers, v \in Verdicts : CompleteScan(w, v)
  \/ PurgeQuarantinedBlob
  \/ RevokeArtefact
  \/ RevokeVersion
  \/ DeactivateMember
  \/ RevokeCredential
  \/ CorruptBlob
  \/ DownloadAttempt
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
  /\ artefactRevoked \in BOOLEAN
  /\ versionRevoked \in BOOLEAN
  /\ memberActive \in BOOLEAN
  /\ credActive \in BOOLEAN
  /\ hasReadScope \in BOOLEAN
  /\ blobIntact \in BOOLEAN
  /\ blobPurged \in BOOLEAN
  /\ hashMatches \in BOOLEAN
  /\ nonCleanDownloadViolation \in BOOLEAN
  /\ revokedDownloadViolation \in BOOLEAN
  /\ staleCommitViolation \in BOOLEAN
  /\ badPurgeViolation \in BOOLEAN

OnlyCleanDownloadable == ~nonCleanDownloadViolation

InstantRevocation == ~revokedDownloadViolation

StaleLeaseCannotCommit == ~staleCommitViolation

QuarantinePurgeSafety ==
  /\ ~badPurgeViolation
  /\ (blobPurged => (scanStatus = "quarantined" /\ ~blobIntact))

AttemptBoundsInv ==
  /\ attempt \in 0..MaxAttempts
  /\ leaseToken = attempt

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
