---- MODULE B04WorkflowFeedSurface ----

VARIABLES
  leaseState,
  leaseActionEnabled,
  retryStatus,
  lastRetryWasSameAmbiguous,
  retryKeyRotated,
  pinState,
  handoffCreateSubmitted,
  evidenceRedacted,
  evidenceContentShown,
  artefactVersionState,
  artefactDownloadVisible,
  detailMatchesSelection,
  detailRendered,
  urlMode,
  urlParamSynced,
  messageRowState,
  editControlVisible

vars == <<
  leaseState,
  leaseActionEnabled,
  retryStatus,
  lastRetryWasSameAmbiguous,
  retryKeyRotated,
  pinState,
  handoffCreateSubmitted,
  evidenceRedacted,
  evidenceContentShown,
  artefactVersionState,
  artefactDownloadVisible,
  detailMatchesSelection,
  detailRendered,
  urlMode,
  urlParamSynced,
  messageRowState,
  editControlVisible
>>

LeaseStates == {"aligned", "drifted"}
RetryStatuses == {"idle", "ambiguous"}
RetryOutcomes == {"ambiguous", "settled"}
PinStates == {"clear", "unresolved", "resolved"}
ArtefactVersionStates == {"clean", "pending", "infected", "revoked"}
UrlModes == {"embedded_locked", "standalone_invalid", "standalone_uuid"}
MessageRowStates == {"editable", "deleted", "non_message", "redacted", "archived"}

TypeOK ==
  /\ leaseState \in LeaseStates
  /\ leaseActionEnabled \in BOOLEAN
  /\ retryStatus \in RetryStatuses
  /\ lastRetryWasSameAmbiguous \in BOOLEAN
  /\ retryKeyRotated \in BOOLEAN
  /\ pinState \in PinStates
  /\ handoffCreateSubmitted \in BOOLEAN
  /\ evidenceRedacted \in BOOLEAN
  /\ evidenceContentShown \in BOOLEAN
  /\ artefactVersionState \in ArtefactVersionStates
  /\ artefactDownloadVisible \in BOOLEAN
  /\ detailMatchesSelection \in BOOLEAN
  /\ detailRendered \in BOOLEAN
  /\ urlMode \in UrlModes
  /\ urlParamSynced \in BOOLEAN
  /\ messageRowState \in MessageRowStates
  /\ editControlVisible \in BOOLEAN

RequestLeaseAndRetryBounds ==
  /\ (leaseActionEnabled => leaseState = "aligned")
  /\ (lastRetryWasSameAmbiguous => ~retryKeyRotated)

HandoffPinAndRedactionBounds ==
  /\ (handoffCreateSubmitted => pinState \in {"clear", "resolved"})
  /\ (evidenceContentShown => ~evidenceRedacted)

ArtefactScanAndDownloadBounds ==
  /\ (artefactDownloadVisible => artefactVersionState = "clean")
  /\ (detailRendered => detailMatchesSelection)

FeedUrlAndEditBounds ==
  /\ (urlParamSynced => urlMode = "standalone_uuid")
  /\ (editControlVisible => messageRowState = "editable")

Init ==
  /\ leaseState = "aligned"
  /\ leaseActionEnabled = TRUE
  /\ retryStatus = "idle"
  /\ lastRetryWasSameAmbiguous = FALSE
  /\ retryKeyRotated = FALSE
  /\ pinState = "clear"
  /\ handoffCreateSubmitted = TRUE
  /\ evidenceRedacted = FALSE
  /\ evidenceContentShown = TRUE
  /\ artefactVersionState = "clean"
  /\ artefactDownloadVisible = TRUE
  /\ detailMatchesSelection = TRUE
  /\ detailRendered = TRUE
  /\ urlMode = "standalone_uuid"
  /\ urlParamSynced = TRUE
  /\ messageRowState = "editable"
  /\ editControlVisible = TRUE

EvaluatePoolLease(nextLeaseState) ==
  /\ nextLeaseState \in LeaseStates
  /\ LET
       allowLease == nextLeaseState = "aligned"
     IN
       /\ leaseState' = nextLeaseState
       /\ leaseActionEnabled' = allowLease
       /\ UNCHANGED <<
            retryStatus, lastRetryWasSameAmbiguous, retryKeyRotated,
            pinState, handoffCreateSubmitted, evidenceRedacted, evidenceContentShown,
            artefactVersionState, artefactDownloadVisible,
            detailMatchesSelection, detailRendered,
            urlMode, urlParamSynced, messageRowState, editControlVisible
          >>

SubmitRequestRetry(samePayload, outcome) ==
  /\ samePayload \in BOOLEAN
  /\ outcome \in RetryOutcomes
  /\ LET
       sameAmbiguous == retryStatus = "ambiguous" /\ samePayload
       rotateKey == ~sameAmbiguous
     IN
       /\ lastRetryWasSameAmbiguous' = sameAmbiguous
       /\ retryKeyRotated' = rotateKey
       /\ retryStatus' = IF outcome = "ambiguous" THEN "ambiguous" ELSE "idle"
       /\ UNCHANGED <<
            leaseState, leaseActionEnabled,
            pinState, handoffCreateSubmitted, evidenceRedacted, evidenceContentShown,
            artefactVersionState, artefactDownloadVisible,
            detailMatchesSelection, detailRendered,
            urlMode, urlParamSynced, messageRowState, editControlVisible
          >>

EvaluateHandoffPinReview(nextPinState, redacted) ==
  /\ nextPinState \in PinStates
  /\ redacted \in BOOLEAN
  /\ LET
       allowCreate == nextPinState \in {"clear", "resolved"}
       showEvidence == ~redacted
     IN
       /\ pinState' = nextPinState
       /\ handoffCreateSubmitted' = allowCreate
       /\ evidenceRedacted' = redacted
       /\ evidenceContentShown' = showEvidence
       /\ UNCHANGED <<
            leaseState, leaseActionEnabled,
            retryStatus, lastRetryWasSameAmbiguous, retryKeyRotated,
            artefactVersionState, artefactDownloadVisible,
            detailMatchesSelection, detailRendered,
            urlMode, urlParamSynced, messageRowState, editControlVisible
          >>

CheckArtefactDownload(nextVersionState) ==
  /\ nextVersionState \in ArtefactVersionStates
  /\ LET
       allowDownload == nextVersionState = "clean"
     IN
       /\ artefactVersionState' = nextVersionState
       /\ artefactDownloadVisible' = allowDownload
       /\ UNCHANGED <<
            leaseState, leaseActionEnabled,
            retryStatus, lastRetryWasSameAmbiguous, retryKeyRotated,
            pinState, handoffCreateSubmitted, evidenceRedacted, evidenceContentShown,
            detailMatchesSelection, detailRendered,
            urlMode, urlParamSynced, messageRowState, editControlVisible
          >>

ResolveSelectedDetail(matchesSelection) ==
  /\ matchesSelection \in BOOLEAN
  /\ LET
       acceptDetail == matchesSelection
     IN
       /\ detailMatchesSelection' = matchesSelection
       /\ detailRendered' = acceptDetail
       /\ UNCHANGED <<
            leaseState, leaseActionEnabled,
            retryStatus, lastRetryWasSameAmbiguous, retryKeyRotated,
            pinState, handoffCreateSubmitted, evidenceRedacted, evidenceContentShown,
            artefactVersionState, artefactDownloadVisible,
            urlMode, urlParamSynced, messageRowState, editControlVisible
          >>

SyncStandaloneUrl(mode) ==
  /\ mode \in UrlModes
  /\ LET
       allowUrlSync == mode = "standalone_uuid"
     IN
       /\ urlMode' = mode
       /\ urlParamSynced' = allowUrlSync
       /\ UNCHANGED <<
            leaseState, leaseActionEnabled,
            retryStatus, lastRetryWasSameAmbiguous, retryKeyRotated,
            pinState, handoffCreateSubmitted, evidenceRedacted, evidenceContentShown,
            artefactVersionState, artefactDownloadVisible,
            detailMatchesSelection, detailRendered,
            messageRowState, editControlVisible
          >>

EvaluateMessageEdit(rowState) ==
  /\ rowState \in MessageRowStates
  /\ LET
       allowEdit == rowState = "editable"
     IN
       /\ messageRowState' = rowState
       /\ editControlVisible' = allowEdit
       /\ UNCHANGED <<
            leaseState, leaseActionEnabled,
            retryStatus, lastRetryWasSameAmbiguous, retryKeyRotated,
            pinState, handoffCreateSubmitted, evidenceRedacted, evidenceContentShown,
            artefactVersionState, artefactDownloadVisible,
            detailMatchesSelection, detailRendered,
            urlMode, urlParamSynced
          >>

Stutter ==
  UNCHANGED vars

Next ==
  \/ \E l \in LeaseStates : EvaluatePoolLease(l)
  \/ \E s \in BOOLEAN, o \in RetryOutcomes : SubmitRequestRetry(s, o)
  \/ \E p \in PinStates, r \in BOOLEAN : EvaluateHandoffPinReview(p, r)
  \/ \E v \in ArtefactVersionStates : CheckArtefactDownload(v)
  \/ \E m \in BOOLEAN : ResolveSelectedDetail(m)
  \/ \E u \in UrlModes : SyncStandaloneUrl(u)
  \/ \E k \in MessageRowStates : EvaluateMessageEdit(k)
  \/ Stutter

Spec ==
  /\ Init
  /\ [][Next]_vars

====
