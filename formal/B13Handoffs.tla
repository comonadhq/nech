-------------------- MODULE B13Handoffs --------------------
EXTENDS Naturals

CONSTANTS
  Workers,
  MaxAttempts

VARIABLES
  handoffStatus,
  sourceMember,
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
  sourceMember,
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
BuildOutcomes == {"none", "built", "retry", "fail"}
ZipScanStatuses == {"none", "pending", "clean", "quarantined", "scan_failed"}
DownloadStates == {"idle", "downloaded_requester", "downloaded_other"}

ComputeVisibility(isMember, defect) ==
  IF ~isMember THEN "redacted_access_lost"
  ELSE IF defect = "deleted" THEN "redacted_deleted"
  ELSE IF defect = "revoked" THEN "redacted_revoked"
  ELSE IF defect = "quarantined" THEN "redacted_quarantined"
  ELSE "visible"

Init ==
  /\ handoffStatus = "open"
  /\ sourceMember \in BOOLEAN
  /\ sourceDefect \in SourceDefects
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

AcceptHandoff ==
  /\ handoffStatus = "open"
  /\ handoffStatus' = "accepted"
  /\ UNCHANGED <<
       sourceMember, sourceDefect, previewOutcome,
       exportStatus, attempt, leaseToken, leaseExpired, workerToken, workerBuilt,
       requesterActive, zipArtefactPublished, zipScanStatus, zipRevoked, exportedItem, dlState
     >>

AskClarification ==
  /\ handoffStatus = "accepted"
  /\ handoffStatus' = "needs_clarification"
  /\ UNCHANGED <<
       sourceMember, sourceDefect, previewOutcome,
       exportStatus, attempt, leaseToken, leaseExpired, workerToken, workerBuilt,
       requesterActive, zipArtefactPublished, zipScanStatus, zipRevoked, exportedItem, dlState
     >>

ProvideClarification ==
  /\ handoffStatus = "needs_clarification"
  /\ handoffStatus' = "accepted"
  /\ UNCHANGED <<
       sourceMember, sourceDefect, previewOutcome,
       exportStatus, attempt, leaseToken, leaseExpired, workerToken, workerBuilt,
       requesterActive, zipArtefactPublished, zipScanStatus, zipRevoked, exportedItem, dlState
     >>

ReturnResult ==
  /\ handoffStatus = "accepted"
  /\ handoffStatus' = "returned"
  /\ UNCHANGED <<
       sourceMember, sourceDefect, previewOutcome,
       exportStatus, attempt, leaseToken, leaseExpired, workerToken, workerBuilt,
       requesterActive, zipArtefactPublished, zipScanStatus, zipRevoked, exportedItem, dlState
     >>

CompleteHandoff ==
  /\ handoffStatus = "returned"
  /\ handoffStatus' = "completed"
  /\ UNCHANGED <<
       sourceMember, sourceDefect, previewOutcome,
       exportStatus, attempt, leaseToken, leaseExpired, workerToken, workerBuilt,
       requesterActive, zipArtefactPublished, zipScanStatus, zipRevoked, exportedItem, dlState
     >>

DeclineHandoff ==
  /\ handoffStatus = "open"
  /\ handoffStatus' = "declined"
  /\ UNCHANGED <<
       sourceMember, sourceDefect, previewOutcome,
       exportStatus, attempt, leaseToken, leaseExpired, workerToken, workerBuilt,
       requesterActive, zipArtefactPublished, zipScanStatus, zipRevoked, exportedItem, dlState
     >>

CancelHandoff ==
  /\ handoffStatus \in {"open", "accepted", "needs_clarification", "returned"}
  /\ handoffStatus' = "cancelled"
  /\ UNCHANGED <<
       sourceMember, sourceDefect, previewOutcome,
       exportStatus, attempt, leaseToken, leaseExpired, workerToken, workerBuilt,
       requesterActive, zipArtefactPublished, zipScanStatus, zipRevoked, exportedItem, dlState
     >>

EvaluatePreview ==
  /\ previewOutcome = "idle"
  /\ previewOutcome' = ComputeVisibility(sourceMember, sourceDefect)
  /\ UNCHANGED <<
       handoffStatus, sourceMember, sourceDefect,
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
       handoffStatus, sourceMember, sourceDefect, previewOutcome,
       requesterActive, zipArtefactPublished, zipScanStatus, zipRevoked, exportedItem, dlState
     >>

ExpireExportLease ==
  /\ exportStatus = "exporting"
  /\ ~leaseExpired
  /\ leaseExpired' = TRUE
  /\ UNCHANGED <<
       handoffStatus, sourceMember, sourceDefect, previewOutcome,
       exportStatus, attempt, leaseToken, workerToken, workerBuilt,
       requesterActive, zipArtefactPublished, zipScanStatus, zipRevoked, exportedItem, dlState
     >>

WorkerBuildZip(w, outcome) ==
  /\ w \in Workers
  /\ outcome \in {"built", "retry", "fail"}
  /\ workerToken[w] > 0
  /\ workerBuilt[w] = "none"
  /\ workerBuilt' = [workerBuilt EXCEPT ![w] = outcome]
  /\ UNCHANGED <<
       handoffStatus, sourceMember, sourceDefect, previewOutcome,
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
            handoffStatus, sourceMember, sourceDefect, previewOutcome,
            exportStatus, attempt, leaseToken, leaseExpired,
            requesterActive, zipArtefactPublished, zipScanStatus, zipRevoked, exportedItem, dlState
          >>
     ELSE IF ~requesterActive \/ workerBuilt[w] = "fail" THEN
       /\ exportStatus' = "failed"
       /\ leaseExpired' = FALSE
       /\ workerToken' = [workerToken EXCEPT ![w] = 0]
       /\ workerBuilt' = [workerBuilt EXCEPT ![w] = "none"]
       /\ UNCHANGED <<
            handoffStatus, sourceMember, sourceDefect, previewOutcome,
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
            handoffStatus, sourceMember, sourceDefect, previewOutcome,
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
       /\ exportedItem' = ComputeVisibility(sourceMember, sourceDefect)
       /\ UNCHANGED <<
            handoffStatus, sourceMember, sourceDefect, previewOutcome,
            attempt, leaseToken, requesterActive, zipRevoked, dlState
          >>

ScanExportZip(verdict) ==
  /\ zipArtefactPublished
  /\ zipScanStatus = "pending"
  /\ verdict \in {"clean", "quarantined", "scan_failed"}
  /\ zipScanStatus' = verdict
  /\ UNCHANGED <<
       handoffStatus, sourceMember, sourceDefect, previewOutcome,
       exportStatus, attempt, leaseToken, leaseExpired, workerToken, workerBuilt,
       requesterActive, zipArtefactPublished, zipRevoked, exportedItem, dlState
     >>

RevokeRequesterAccess ==
  /\ requesterActive
  /\ requesterActive' = FALSE
  /\ UNCHANGED <<
       handoffStatus, sourceMember, sourceDefect, previewOutcome,
       exportStatus, attempt, leaseToken, leaseExpired, workerToken, workerBuilt,
       zipArtefactPublished, zipScanStatus, zipRevoked, exportedItem, dlState
     >>

RevokeExportZip ==
  /\ zipArtefactPublished
  /\ ~zipRevoked
  /\ zipRevoked' = TRUE
  /\ UNCHANGED <<
       handoffStatus, sourceMember, sourceDefect, previewOutcome,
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
       handoffStatus, sourceMember, sourceDefect, previewOutcome,
       exportStatus, attempt, leaseToken, leaseExpired, workerToken, workerBuilt,
       requesterActive, zipArtefactPublished, zipScanStatus, zipRevoked, exportedItem
     >>

StutterDone ==
  /\ exportStatus \in ExportTerminal
  /\ (zipArtefactPublished => zipScanStatus \in {"clean", "quarantined", "scan_failed"})
  /\ UNCHANGED vars

Next ==
  \/ AcceptHandoff
  \/ AskClarification
  \/ ProvideClarification
  \/ ReturnResult
  \/ CompleteHandoff
  \/ DeclineHandoff
  \/ CancelHandoff
  \/ EvaluatePreview
  \/ \E w \in Workers : ClaimExport(w)
  \/ ExpireExportLease
  \/ \E w \in Workers, o \in {"built", "retry", "fail"} : WorkerBuildZip(w, o)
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
  /\ sourceMember \in BOOLEAN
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
  /\ zipArtefactPublished => (exportStatus = "ready" /\ zipScanStatus # "none")
  /\ (exportStatus = "failed") => ~zipArtefactPublished

RedactionHidesInaccessible ==
  /\ (previewOutcome # "idle") =>
       (/\ (~sourceMember => previewOutcome = "redacted_access_lost")
        /\ ((sourceMember /\ sourceDefect = "deleted") => previewOutcome = "redacted_deleted")
        /\ ((sourceMember /\ sourceDefect = "revoked") => previewOutcome = "redacted_revoked")
        /\ ((sourceMember /\ sourceDefect = "quarantined") => previewOutcome = "redacted_quarantined")
        /\ ((sourceMember /\ sourceDefect = "none") => previewOutcome = "visible"))
  /\ (exportStatus = "ready") =>
       (/\ (~sourceMember => exportedItem = "redacted_access_lost")
        /\ ((sourceMember /\ sourceDefect = "deleted") => exportedItem = "redacted_deleted")
        /\ ((sourceMember /\ sourceDefect = "revoked") => exportedItem = "redacted_revoked")
        /\ ((sourceMember /\ sourceDefect = "quarantined") => exportedItem = "redacted_quarantined")
        /\ ((sourceMember /\ sourceDefect = "none") => exportedItem = "visible"))

LegalHandoffEdge(from, to) ==
  \/ (from = "open" /\ to \in {"accepted", "declined", "cancelled"})
  \/ (from = "accepted" /\ to \in {"needs_clarification", "returned", "cancelled"})
  \/ (from = "needs_clarification" /\ to \in {"accepted", "cancelled"})
  \/ (from = "returned" /\ to \in {"completed", "cancelled"})

HandoffTransitionsValid ==
  [][(handoffStatus' # handoffStatus) => LegalHandoffEdge(handoffStatus, handoffStatus')]_vars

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
  [][(exportStatus \in ExportTerminal) => (exportStatus' = exportStatus)]_vars

ExportTerminates ==
  <>(exportStatus \in ExportTerminal)

=============================================================================
