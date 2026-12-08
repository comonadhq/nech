-------------------- MODULE B13Handoffs --------------------
EXTENDS Naturals

CONSTANTS
  Workers,
  MaxAttempts

VARIABLES
  handoffStatus,
  lastActor,
  sourceMember,
  sourceScope,
  sourceDefect,
  previewOutcome,
  exportStatus,
  attempt,
  leaseToken,
  leaseExpired,
  workerToken,
  workerBuilt,
  requesterActive,
  zipArtefactPublished,
  zipScanStatus,
  zipRevoked,
  exportedItem,
  dlState

vars == <<
  handoffStatus,
  lastActor,
  sourceMember,
  sourceScope,
  sourceDefect,
  previewOutcome,
  exportStatus,
  attempt,
  leaseToken,
  leaseExpired,
  workerToken,
  workerBuilt,
  requesterActive,
  zipArtefactPublished,
  zipScanStatus,
  zipRevoked,
  exportedItem,
  dlState
>>

Actors == {"sender", "recipient", "admin"}
LastActors == {"none", "sender", "recipient", "admin"}
HandoffStatuses == {
  "open",
  "accepted",
  "needs_clarification",
  "returned",
  "completed",
  "declined",
  "cancelled"
}
HandoffTerminal == {"completed", "declined", "cancelled"}
SourceDefects == {"none", "deleted", "revoked", "quarantined"}
VisibilityOutcomes == {
  "idle",
  "visible",
  "redacted_access_lost",
  "redacted_deleted",
  "redacted_revoked",
  "redacted_quarantined"
}
ExportStatuses == {"pending", "exporting", "ready", "failed"}
ExportTerminal == {"ready", "failed"}
BuildOutcomes == {
  "none",
  "visible",
  "redacted_access_lost",
  "redacted_deleted",
  "redacted_revoked",
  "redacted_quarantined",
  "retry",
  "fail"
}
ZipScanStatuses == {"none", "pending", "clean", "quarantined", "scan_failed"}
DownloadStates == {"idle", "downloaded_requester", "downloaded_other"}

ComputeVisibility(isMember, hasScope, defect) ==
  IF ~isMember \/ ~hasScope THEN "redacted_access_lost"
  ELSE IF defect = "deleted" THEN "redacted_deleted"
  ELSE IF defect = "revoked" THEN "redacted_revoked"
  ELSE IF defect = "quarantined" THEN "redacted_quarantined"
  ELSE "visible"

Init ==
  /\ handoffStatus = "open"
  /\ lastActor = "none"
  /\ sourceMember = TRUE
  /\ sourceScope = TRUE
  /\ sourceDefect = "none"
  /\ previewOutcome = "idle"
  /\ exportStatus = "pending"
  /\ attempt = 0
  /\ leaseToken = 0
  /\ leaseExpired = FALSE
  /\ workerToken = [w \in Workers |-> 0]
  /\ workerBuilt = [w \in Workers |-> "none"]
  /\ requesterActive = TRUE
  /\ zipArtefactPublished = FALSE
  /\ zipScanStatus = "none"
  /\ zipRevoked = FALSE
  /\ exportedItem = "idle"
  /\ dlState = "idle"

AcceptHandoff(actor) ==
  /\ actor = "recipient"
  /\ handoffStatus = "open"
  /\ exportStatus = "ready"
  /\ attempt = 1
  /\ zipScanStatus = "clean"
  /\ ~zipRevoked
  /\ dlState = "idle"
  /\ previewOutcome = "idle"
  /\ handoffStatus' = "accepted"
  /\ lastActor' = actor
  /\ UNCHANGED <<
       sourceMember, sourceScope, sourceDefect, previewOutcome,
       exportStatus, attempt, leaseToken, leaseExpired, workerToken, workerBuilt,
       requesterActive, zipArtefactPublished, zipScanStatus, zipRevoked, exportedItem, dlState
     >>

AskClarification(actor) ==
  /\ actor = "recipient"
  /\ handoffStatus \in {"open", "accepted"}
  /\ exportStatus = "ready"
  /\ attempt = 1
  /\ zipScanStatus = "clean"
  /\ ~zipRevoked
  /\ dlState = "idle"
  /\ previewOutcome = "idle"
  /\ handoffStatus' = "needs_clarification"
  /\ lastActor' = actor
  /\ UNCHANGED <<
       sourceMember, sourceScope, sourceDefect, previewOutcome,
       exportStatus, attempt, leaseToken, leaseExpired, workerToken, workerBuilt,
       requesterActive, zipArtefactPublished, zipScanStatus, zipRevoked, exportedItem, dlState
     >>

ProvideClarification(actor) ==
  /\ actor = "sender"
  /\ handoffStatus = "needs_clarification"
  /\ exportStatus = "ready"
  /\ attempt = 1
  /\ zipScanStatus = "clean"
  /\ ~zipRevoked
  /\ dlState = "idle"
  /\ previewOutcome = "idle"
  /\ handoffStatus' = "accepted"
  /\ lastActor' = actor
  /\ UNCHANGED <<
       sourceMember, sourceScope, sourceDefect, previewOutcome,
       exportStatus, attempt, leaseToken, leaseExpired, workerToken, workerBuilt,
       requesterActive, zipArtefactPublished, zipScanStatus, zipRevoked, exportedItem, dlState
     >>

ReturnResult(actor) ==
  /\ actor = "recipient"
  /\ handoffStatus \in {"open", "accepted", "needs_clarification"}
  /\ exportStatus = "ready"
  /\ attempt = 1
  /\ zipScanStatus = "clean"
  /\ ~zipRevoked
  /\ dlState = "idle"
  /\ previewOutcome = "idle"
  /\ handoffStatus' = "returned"
  /\ lastActor' = actor
  /\ UNCHANGED <<
       sourceMember, sourceScope, sourceDefect, previewOutcome,
       exportStatus, attempt, leaseToken, leaseExpired, workerToken, workerBuilt,
       requesterActive, zipArtefactPublished, zipScanStatus, zipRevoked, exportedItem, dlState
     >>

CompleteHandoff(actor) ==
  /\ actor = "sender"
  /\ handoffStatus = "returned"
  /\ exportStatus = "ready"
  /\ attempt = 1
  /\ zipScanStatus = "clean"
  /\ ~zipRevoked
  /\ dlState = "idle"
  /\ previewOutcome = "idle"
  /\ handoffStatus' = "completed"
  /\ lastActor' = actor
  /\ UNCHANGED <<
       sourceMember, sourceScope, sourceDefect, previewOutcome,
       exportStatus, attempt, leaseToken, leaseExpired, workerToken, workerBuilt,
       requesterActive, zipArtefactPublished, zipScanStatus, zipRevoked, exportedItem, dlState
     >>

DeclineHandoff(actor) ==
  /\ actor = "recipient"
  /\ handoffStatus \in {"open", "accepted", "needs_clarification"}
  /\ exportStatus = "ready"
  /\ attempt = 1
  /\ zipScanStatus = "clean"
  /\ ~zipRevoked
  /\ dlState = "idle"
  /\ previewOutcome = "idle"
  /\ handoffStatus' = "declined"
  /\ lastActor' = actor
  /\ UNCHANGED <<
       sourceMember, sourceScope, sourceDefect, previewOutcome,
       exportStatus, attempt, leaseToken, leaseExpired, workerToken, workerBuilt,
       requesterActive, zipArtefactPublished, zipScanStatus, zipRevoked, exportedItem, dlState
     >>

CancelHandoff(actor) ==
  /\ actor \in {"sender", "admin"}
  /\ handoffStatus \in {"open", "accepted", "needs_clarification", "returned"}
  /\ exportStatus = "ready"
  /\ attempt = 1
  /\ zipScanStatus = "clean"
  /\ ~zipRevoked
  /\ dlState = "idle"
  /\ previewOutcome = "idle"
  /\ handoffStatus' = "cancelled"
  /\ lastActor' = actor
  /\ UNCHANGED <<
       sourceMember, sourceScope, sourceDefect, previewOutcome,
       exportStatus, attempt, leaseToken, leaseExpired, workerToken, workerBuilt,
       requesterActive, zipArtefactPublished, zipScanStatus, zipRevoked, exportedItem, dlState
     >>

RevokeSourceMember ==
  /\ sourceMember
  /\ sourceMember' = FALSE
  /\ UNCHANGED <<
       handoffStatus, lastActor, sourceScope, sourceDefect, previewOutcome,
       exportStatus, attempt, leaseToken, leaseExpired, workerToken, workerBuilt,
       requesterActive, zipArtefactPublished, zipScanStatus, zipRevoked, exportedItem, dlState
     >>

DropSourceScope ==
  /\ sourceScope
  /\ sourceScope' = FALSE
  /\ UNCHANGED <<
       handoffStatus, lastActor, sourceMember, sourceDefect, previewOutcome,
       exportStatus, attempt, leaseToken, leaseExpired, workerToken, workerBuilt,
       requesterActive, zipArtefactPublished, zipScanStatus, zipRevoked, exportedItem, dlState
     >>

MutateSourceDefect(defect) ==
  /\ sourceDefect = "none"
  /\ defect \in {"deleted", "revoked", "quarantined"}
  /\ sourceDefect' = defect
  /\ UNCHANGED <<
       handoffStatus, lastActor, sourceMember, sourceScope, previewOutcome,
       exportStatus, attempt, leaseToken, leaseExpired, workerToken, workerBuilt,
       requesterActive, zipArtefactPublished, zipScanStatus, zipRevoked, exportedItem, dlState
     >>

EvaluatePreview ==
  /\ exportStatus = "ready"
  /\ attempt = 1
  /\ zipScanStatus = "clean"
  /\ ~zipRevoked
  /\ dlState = "idle"
  /\ handoffStatus = "open"
  /\ previewOutcome # ComputeVisibility(sourceMember, sourceScope, sourceDefect)
  /\ previewOutcome' = ComputeVisibility(sourceMember, sourceScope, sourceDefect)
  /\ UNCHANGED <<
       handoffStatus, lastActor, sourceMember, sourceScope, sourceDefect,
       exportStatus, attempt, leaseToken, leaseExpired, workerToken, workerBuilt,
       requesterActive, zipArtefactPublished, zipScanStatus, zipRevoked, exportedItem, dlState
     >>

ClaimExport(w) ==
  /\ w \in Workers
  /\ exportStatus \in {"pending", "exporting"}
  /\ (exportStatus = "exporting" => leaseExpired)
  /\ IF attempt < MaxAttempts THEN
       /\ exportStatus' = "exporting"
       /\ attempt' = attempt + 1
       /\ leaseToken' = leaseToken + 1
       /\ leaseExpired' = FALSE
       /\ workerToken' = [workerToken EXCEPT ![w] = leaseToken + 1]
       /\ workerBuilt' = [workerBuilt EXCEPT ![w] = "none"]
     ELSE
       /\ exportStatus' = "failed"
       /\ leaseExpired' = FALSE
       /\ UNCHANGED <<attempt, leaseToken, workerToken, workerBuilt>>
  /\ UNCHANGED <<
       handoffStatus, lastActor, sourceMember, sourceScope, sourceDefect, previewOutcome,
       requesterActive, zipArtefactPublished, zipScanStatus, zipRevoked, exportedItem, dlState
     >>

ExpireExportLease ==
  /\ exportStatus = "exporting"
  /\ ~leaseExpired
  /\ leaseExpired' = TRUE
  /\ UNCHANGED <<
       handoffStatus, lastActor, sourceMember, sourceScope, sourceDefect, previewOutcome,
       exportStatus, attempt, leaseToken, workerToken, workerBuilt,
       requesterActive, zipArtefactPublished, zipScanStatus, zipRevoked, exportedItem, dlState
     >>

WorkerBuildZip(w, mode) ==
  /\ w \in Workers
  /\ mode \in {"built", "retry", "fail"}
  /\ workerToken[w] > 0
  /\ workerBuilt[w] = "none"
  /\ workerBuilt' = [
       workerBuilt EXCEPT ![w] =
         IF mode = "built"
           THEN ComputeVisibility(sourceMember, sourceScope, sourceDefect)
           ELSE mode
     ]
  /\ UNCHANGED <<
       handoffStatus, lastActor, sourceMember, sourceScope, sourceDefect, previewOutcome,
       exportStatus, attempt, leaseToken, leaseExpired, workerToken,
       requesterActive, zipArtefactPublished, zipScanStatus, zipRevoked, exportedItem, dlState
     >>

CompleteExport(w) ==
  /\ w \in Workers
  /\ workerToken[w] > 0
  /\ workerBuilt[w] # "none"
  /\ IF exportStatus # "exporting" \/ workerToken[w] # leaseToken THEN
       /\ workerToken' = [workerToken EXCEPT ![w] = 0]
       /\ workerBuilt' = [workerBuilt EXCEPT ![w] = "none"]
       /\ UNCHANGED <<
            handoffStatus, lastActor, sourceMember, sourceScope, sourceDefect, previewOutcome,
            exportStatus, attempt, leaseToken, leaseExpired,
            requesterActive, zipArtefactPublished, zipScanStatus, zipRevoked, exportedItem, dlState
          >>
     ELSE IF ~requesterActive
             \/ workerBuilt[w] = "fail"
             \/ (workerBuilt[w] \in {"visible", "redacted_deleted", "redacted_revoked", "redacted_quarantined"}
                 /\ (~sourceMember \/ ~sourceScope)) THEN
       /\ exportStatus' = "failed"
       /\ leaseExpired' = FALSE
       /\ workerToken' = [workerToken EXCEPT ![w] = 0]
       /\ workerBuilt' = [workerBuilt EXCEPT ![w] = "none"]
       /\ UNCHANGED <<
            handoffStatus, lastActor, sourceMember, sourceScope, sourceDefect, previewOutcome,
            attempt, leaseToken,
            requesterActive, zipArtefactPublished, zipScanStatus, zipRevoked, exportedItem, dlState
          >>
     ELSE IF workerBuilt[w] = "retry" THEN
       /\ IF attempt < MaxAttempts THEN
            exportStatus' = "pending"
          ELSE
            exportStatus' = "failed"
       /\ leaseExpired' = FALSE
       /\ workerToken' = [workerToken EXCEPT ![w] = 0]
       /\ workerBuilt' = [workerBuilt EXCEPT ![w] = "none"]
       /\ UNCHANGED <<
            handoffStatus, lastActor, sourceMember, sourceScope, sourceDefect, previewOutcome,
            attempt, leaseToken,
            requesterActive, zipArtefactPublished, zipScanStatus, zipRevoked, exportedItem, dlState
          >>
     ELSE
       /\ exportStatus' = "ready"
       /\ leaseExpired' = FALSE
       /\ workerToken' = [workerToken EXCEPT ![w] = 0]
       /\ workerBuilt' = [workerBuilt EXCEPT ![w] = "none"]
       /\ zipArtefactPublished' = TRUE
       /\ zipScanStatus' = "pending"
       /\ exportedItem' = workerBuilt[w]
       /\ UNCHANGED <<
            handoffStatus, lastActor, sourceMember, sourceScope, sourceDefect, previewOutcome,
            attempt, leaseToken, requesterActive, zipRevoked, dlState
          >>

ScanExportZip(verdict) ==
  /\ zipArtefactPublished
  /\ zipScanStatus = "pending"
  /\ verdict \in {"clean", "quarantined", "scan_failed"}
  /\ zipScanStatus' = verdict
  /\ UNCHANGED <<
       handoffStatus, lastActor, sourceMember, sourceScope, sourceDefect, previewOutcome,
       exportStatus, attempt, leaseToken, leaseExpired, workerToken, workerBuilt,
       requesterActive, zipArtefactPublished, zipRevoked, exportedItem, dlState
     >>

RevokeRequesterAccess ==
  /\ requesterActive
  /\ requesterActive' = FALSE
  /\ UNCHANGED <<
       handoffStatus, lastActor, sourceMember, sourceScope, sourceDefect, previewOutcome,
       exportStatus, attempt, leaseToken, leaseExpired, workerToken, workerBuilt,
       zipArtefactPublished, zipScanStatus, zipRevoked, exportedItem, dlState
     >>

RevokeExportZip ==
  /\ zipArtefactPublished
  /\ ~zipRevoked
  /\ zipRevoked' = TRUE
  /\ UNCHANGED <<
       handoffStatus, lastActor, sourceMember, sourceScope, sourceDefect, previewOutcome,
       exportStatus, attempt, leaseToken, leaseExpired, workerToken, workerBuilt,
       requesterActive, zipArtefactPublished, zipScanStatus, exportedItem, dlState
     >>

DownloadExportZip(isRequester) ==
  /\ isRequester \in BOOLEAN
  /\ dlState = "idle"
  /\ exportStatus = "ready"
  /\ zipArtefactPublished
  /\ zipScanStatus = "clean"
  /\ ~zipRevoked
  /\ requesterActive
  /\ isRequester
  /\ dlState' = IF isRequester THEN "downloaded_requester" ELSE "downloaded_other"
  /\ UNCHANGED <<
       handoffStatus, lastActor, sourceMember, sourceScope, sourceDefect, previewOutcome,
       exportStatus, attempt, leaseToken, leaseExpired, workerToken, workerBuilt,
       requesterActive, zipArtefactPublished, zipScanStatus, zipRevoked, exportedItem
     >>

StutterDone ==
  /\ exportStatus \in ExportTerminal
  /\ (zipArtefactPublished => zipScanStatus \in {"clean", "quarantined", "scan_failed"})
  /\ UNCHANGED vars

Next ==
  \/ \E a \in Actors : AcceptHandoff(a)
  \/ \E a \in Actors : AskClarification(a)
  \/ \E a \in Actors : ProvideClarification(a)
  \/ \E a \in Actors : ReturnResult(a)
  \/ \E a \in Actors : CompleteHandoff(a)
  \/ \E a \in Actors : DeclineHandoff(a)
  \/ \E a \in Actors : CancelHandoff(a)
  \/ RevokeSourceMember
  \/ DropSourceScope
  \/ \E d \in {"deleted", "revoked", "quarantined"} : MutateSourceDefect(d)
  \/ EvaluatePreview
  \/ \E w \in Workers : ClaimExport(w)
  \/ ExpireExportLease
  \/ \E w \in Workers, m \in {"built", "retry", "fail"} : WorkerBuildZip(w, m)
  \/ \E w \in Workers : CompleteExport(w)
  \/ \E v \in {"clean", "quarantined", "scan_failed"} : ScanExportZip(v)
  \/ RevokeRequesterAccess
  \/ RevokeExportZip
  \/ \E r \in BOOLEAN : DownloadExportZip(r)
  \/ StutterDone

Fairness ==
  /\ WF_vars(ExpireExportLease)
  /\ \A w \in Workers : WF_vars(ClaimExport(w))

Spec ==
  Init /\ [][Next]_vars /\ Fairness

TypeOK ==
  /\ handoffStatus \in HandoffStatuses
  /\ lastActor \in LastActors
  /\ sourceMember \in BOOLEAN
  /\ sourceScope \in BOOLEAN
  /\ sourceDefect \in SourceDefects
  /\ previewOutcome \in VisibilityOutcomes
  /\ exportStatus \in ExportStatuses
  /\ attempt \in 0..MaxAttempts
  /\ leaseToken \in 0..MaxAttempts
  /\ leaseExpired \in BOOLEAN
  /\ workerToken \in [Workers -> 0..MaxAttempts]
  /\ workerBuilt \in [Workers -> BuildOutcomes]
  /\ requesterActive \in BOOLEAN
  /\ zipArtefactPublished \in BOOLEAN
  /\ zipScanStatus \in ZipScanStatuses
  /\ zipRevoked \in BOOLEAN
  /\ exportedItem \in VisibilityOutcomes
  /\ dlState \in DownloadStates

AttemptBoundsInv ==
  /\ attempt \in 0..MaxAttempts
  /\ leaseToken = attempt
  /\ \A w \in Workers : workerToken[w] <= leaseToken
  /\ \A w \in Workers : (workerToken[w] = 0) => (workerBuilt[w] = "none")

ExportRequiresCleanScan ==
  /\ (dlState # "idle") =>
       (exportStatus = "ready" /\ zipArtefactPublished /\ zipScanStatus = "clean" /\ dlState = "downloaded_requester")
  /\ zipArtefactPublished => (exportStatus = "ready" /\ zipScanStatus # "none" /\ exportedItem # "idle")
  /\ (exportStatus = "failed") => ~zipArtefactPublished

MatchesLiveVisibility(val) ==
  /\ ((~sourceMember \/ ~sourceScope) => val = "redacted_access_lost")
  /\ ((sourceMember /\ sourceScope /\ sourceDefect = "deleted") => val = "redacted_deleted")
  /\ ((sourceMember /\ sourceScope /\ sourceDefect = "revoked") => val = "redacted_revoked")
  /\ ((sourceMember /\ sourceScope /\ sourceDefect = "quarantined") => val = "redacted_quarantined")
  /\ ((sourceMember /\ sourceScope /\ sourceDefect = "none") => val = "visible")

RedactionHidesInaccessible ==
  [][
    /\ (previewOutcome' # previewOutcome) => MatchesLiveVisibility(previewOutcome')
    /\ \A w \in Workers :
         (workerBuilt[w] = "none" /\ workerBuilt'[w] \in (VisibilityOutcomes \ {"idle"})) =>
           MatchesLiveVisibility(workerBuilt'[w])
    /\ (~zipArtefactPublished /\ zipArtefactPublished') =>
         (exportedItem' # "idle"
          /\ (exportedItem' # "redacted_access_lost" => (sourceMember /\ sourceScope)))
  ]_vars

ExportDownloadSafety ==
  [][
    /\ (~zipArtefactPublished /\ zipArtefactPublished') => (zipScanStatus' = "pending")
    /\ (dlState = "idle" /\ dlState' # "idle") => (~zipRevoked /\ requesterActive)
  ]_vars

LegalHandoffTransition(from, to, actor) ==
  \/ (from = "open" /\ to = "accepted" /\ actor = "recipient")
  \/ (from = "open" /\ to = "needs_clarification" /\ actor = "recipient")
  \/ (from = "open" /\ to = "returned" /\ actor = "recipient")
  \/ (from = "open" /\ to = "declined" /\ actor = "recipient")
  \/ (from = "open" /\ to = "cancelled" /\ actor \in {"sender", "admin"})
  \/ (from = "accepted" /\ to = "needs_clarification" /\ actor = "recipient")
  \/ (from = "accepted" /\ to = "returned" /\ actor = "recipient")
  \/ (from = "accepted" /\ to = "declined" /\ actor = "recipient")
  \/ (from = "accepted" /\ to = "cancelled" /\ actor \in {"sender", "admin"})
  \/ (from = "needs_clarification" /\ to = "accepted" /\ actor = "sender")
  \/ (from = "needs_clarification" /\ to = "returned" /\ actor = "recipient")
  \/ (from = "needs_clarification" /\ to = "declined" /\ actor = "recipient")
  \/ (from = "needs_clarification" /\ to = "cancelled" /\ actor \in {"sender", "admin"})
  \/ (from = "returned" /\ to = "completed" /\ actor = "sender")
  \/ (from = "returned" /\ to = "cancelled" /\ actor \in {"sender", "admin"})

HandoffTransitionsValid ==
  [][(handoffStatus' # handoffStatus) => LegalHandoffTransition(handoffStatus, handoffStatus', lastActor')]_vars

StaleExportLeaseCannotCommit ==
  [][
    (exportStatus' # exportStatus /\ leaseToken' = leaseToken /\
     ~(workerToken' = workerToken /\ attempt = MaxAttempts /\ exportStatus' = "failed" /\
       (exportStatus = "pending" \/ (exportStatus = "exporting" /\ leaseExpired)))) =>
      (exportStatus = "exporting" /\
       \E w \in Workers : workerToken[w] = leaseToken /\ workerToken'[w] = 0)
  ]_vars

InactiveRequesterCannotPublish ==
  [][(~zipArtefactPublished /\ zipArtefactPublished') => requesterActive]_vars

ExportTerminalAbsorbing ==
  [][(exportStatus \in ExportTerminal) => (exportStatus' = exportStatus /\ exportedItem' = exportedItem)]_vars

ExportTerminates ==
  <>(exportStatus \in ExportTerminal)

=============================================================================
