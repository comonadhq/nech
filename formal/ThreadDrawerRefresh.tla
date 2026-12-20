---- MODULE ThreadDrawerRefresh ----
EXTENDS Naturals

VARIABLES
  activeTick,
  committedReplies,
  loadingMore,
  pendingTarget,
  drainReq,
  drainDone,
  inFlightTick,
  inFlightState,
  inFlightPages,
  inFlightDrain,
  loadMoreRequested,
  lastSettledClean,
  lastSettledPages

vars == <<
  activeTick,
  committedReplies,
  loadingMore,
  pendingTarget,
  drainReq,
  drainDone,
  inFlightTick,
  inFlightState,
  inFlightPages,
  inFlightDrain,
  loadMoreRequested,
  lastSettledClean,
  lastSettledPages
>>

Ticks == 0..3
Pages == 1..2
Targets == {0, 2}
DrainTickets == 0..2
FetchStates == {"idle", "fetching", "resolved", "page_err", "fetch_err"}

Init ==
  /\ activeTick = 0
  /\ committedReplies = 1
  /\ loadingMore = FALSE
  /\ pendingTarget = 0
  /\ drainReq = 0
  /\ drainDone = 0
  /\ inFlightTick = 0
  /\ inFlightState = "idle"
  /\ inFlightPages = 0
  /\ inFlightDrain = 0
  /\ loadMoreRequested = FALSE
  /\ lastSettledClean = FALSE
  /\ lastSettledPages = 1

LoadMoreClick ==
  /\ inFlightState = "idle"
  /\ committedReplies = 1
  /\ ~loadingMore
  /\ loadingMore' = TRUE
  /\ loadMoreRequested' = TRUE
  /\ lastSettledClean' = FALSE
  /\ UNCHANGED <<
       activeTick, committedReplies, pendingTarget, drainReq, drainDone,
       inFlightTick, inFlightState, inFlightPages, inFlightDrain,
       lastSettledPages
     >>

LoadMoreSettle ==
  /\ inFlightState = "idle"
  /\ loadingMore
  /\ loadingMore' = FALSE
  /\ pendingTarget' = 2
  /\ loadMoreRequested' = TRUE
  /\ lastSettledClean' = FALSE
  /\ UNCHANGED <<
       activeTick, committedReplies, drainReq, drainDone,
       inFlightTick, inFlightState, inFlightPages, inFlightDrain,
       lastSettledPages
     >>

SendReply ==
  /\ drainReq < 2
  /\ drainReq' = drainReq + 1
  /\ loadMoreRequested' = TRUE
  /\ lastSettledClean' = FALSE
  /\ UNCHANGED <<
       activeTick, committedReplies, loadingMore, pendingTarget, drainDone,
       inFlightTick, inFlightState, inFlightPages, inFlightDrain,
       lastSettledPages
     >>

StartRefresh ==
  /\ activeTick < 3
  /\ LET
       nextTick == activeTick + 1
       wasLoading == loadingMore
       nextPending == IF wasLoading \/ committedReplies = 2 THEN 2 ELSE pendingTarget
       needPage2 ==
         (committedReplies = 2)
         \/ wasLoading
         \/ (nextPending = 2)
         \/ (drainReq > drainDone)
       nextDrain == IF drainReq > drainDone THEN drainReq ELSE 0
     IN
       /\ activeTick' = nextTick
       /\ loadingMore' = FALSE
       /\ pendingTarget' = nextPending
       /\ inFlightTick' = nextTick
       /\ inFlightState' = "fetching"
       /\ inFlightPages' = IF needPage2 THEN 2 ELSE 1
       /\ inFlightDrain' = nextDrain
       /\ lastSettledClean' = FALSE
  /\ UNCHANGED <<
       committedReplies, drainReq, drainDone,
       loadMoreRequested, lastSettledPages
     >>

ResolveRefreshOk ==
  /\ inFlightState = "fetching"
  /\ inFlightState' = "resolved"
  /\ pendingTarget' = pendingTarget
  /\ drainDone' = drainDone
  /\ UNCHANGED <<
       activeTick, committedReplies, loadingMore, drainReq,
       inFlightTick, inFlightPages, inFlightDrain,
       loadMoreRequested, lastSettledClean, lastSettledPages
     >>

ResolveRefreshPageErr ==
  /\ inFlightState = "fetching"
  /\ inFlightPages = 2
  /\ inFlightState' = "page_err"
  /\ inFlightPages' = 1
  /\ inFlightDrain' = 0
  /\ UNCHANGED <<
       activeTick, committedReplies, loadingMore, pendingTarget,
       drainReq, drainDone, inFlightTick,
       loadMoreRequested, lastSettledClean, lastSettledPages
     >>

ResolveRefreshFetchErr ==
  /\ inFlightState = "fetching"
  /\ inFlightState' = "fetch_err"
  /\ inFlightPages' = 0
  /\ inFlightDrain' = 0
  /\ UNCHANGED <<
       activeTick, committedReplies, loadingMore, pendingTarget,
       drainReq, drainDone, inFlightTick,
       loadMoreRequested, lastSettledClean, lastSettledPages
     >>

CommitRefresh ==
  /\ inFlightTick = activeTick
  /\ \/ /\ inFlightState = "resolved"
        /\ committedReplies' = inFlightPages
        /\ pendingTarget' = IF inFlightPages = 2 THEN 0 ELSE pendingTarget
        /\ drainDone' =
             IF inFlightDrain > drainDone /\ inFlightDrain <= drainReq
               THEN inFlightDrain
               ELSE drainDone
        /\ inFlightState' = "idle"
        /\ lastSettledClean' = TRUE
        /\ lastSettledPages' = inFlightPages
     \/ /\ inFlightState = "page_err"
        /\ committedReplies' = inFlightPages
        /\ pendingTarget' = pendingTarget
        /\ drainDone' = drainDone
        /\ inFlightState' = "idle"
        /\ lastSettledClean' = FALSE
        /\ lastSettledPages' = lastSettledPages
     \/ /\ inFlightState = "fetch_err"
        /\ committedReplies' = committedReplies
        /\ pendingTarget' = pendingTarget
        /\ drainDone' = drainDone
        /\ inFlightState' = "idle"
        /\ lastSettledClean' = FALSE
        /\ lastSettledPages' = lastSettledPages
  /\ UNCHANGED <<
       activeTick, loadingMore, drainReq,
       inFlightTick, inFlightPages, inFlightDrain, loadMoreRequested
     >>

Done ==
  /\ activeTick = 3
  /\ inFlightState = "idle"
  /\ UNCHANGED vars

Next ==
  \/ LoadMoreClick
  \/ LoadMoreSettle
  \/ SendReply
  \/ StartRefresh
  \/ ResolveRefreshOk
  \/ ResolveRefreshPageErr
  \/ ResolveRefreshFetchErr
  \/ CommitRefresh
  \/ Done

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ activeTick \in Ticks
  /\ committedReplies \in Pages
  /\ loadingMore \in BOOLEAN
  /\ pendingTarget \in Targets
  /\ drainReq \in DrainTickets
  /\ drainDone \in DrainTickets
  /\ inFlightTick \in Ticks
  /\ inFlightState \in FetchStates
  /\ inFlightPages \in 0..2
  /\ inFlightDrain \in DrainTickets
  /\ loadMoreRequested \in BOOLEAN
  /\ lastSettledClean \in BOOLEAN
  /\ lastSettledPages \in Pages

DrainTicketBound ==
  drainDone <= drainReq

PendingTargetPreserved ==
  (loadMoreRequested /\ committedReplies < 2 /\ ~loadingMore)
    => (pendingTarget = 2 \/ drainDone < drainReq)

NoPageDropOnCleanCommit ==
  (lastSettledClean /\ loadMoreRequested /\ drainDone = drainReq)
    => (committedReplies = 2 /\ lastSettledPages = 2)

ThreadDrawerRefreshSafety ==
  /\ DrainTicketBound
  /\ PendingTargetPreserved
  /\ NoPageDropOnCleanCommit
====
