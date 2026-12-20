---- MODULE ThreadDrawerRefresh ----
EXTENDS Naturals

VARIABLES
  activeTick,
  committedReplies,
  loadingMore,
  pendingTarget,
  drainReq,
  drainDone,
  drainSatisfiedTicket,
  inFlightTick,
  inFlightState,
  inFlightPages,
  inFlightDrain,
  page2TargetRequested,
  lastSettledClean,
  lastSettledPages

vars == <<
  activeTick,
  committedReplies,
  loadingMore,
  pendingTarget,
  drainReq,
  drainDone,
  drainSatisfiedTicket,
  inFlightTick,
  inFlightState,
  inFlightPages,
  inFlightDrain,
  page2TargetRequested,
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
  /\ drainSatisfiedTicket = 0
  /\ inFlightTick = 0
  /\ inFlightState = "idle"
  /\ inFlightPages = 0
  /\ inFlightDrain = 0
  /\ page2TargetRequested = FALSE
  /\ lastSettledClean = FALSE
  /\ lastSettledPages = 1

LoadMoreClick ==
  /\ inFlightState = "idle"
  /\ committedReplies = 1
  /\ ~loadingMore
  /\ loadingMore' = TRUE
  /\ page2TargetRequested' = TRUE
  /\ lastSettledClean' = FALSE
  /\ UNCHANGED <<
       activeTick, committedReplies, pendingTarget, drainReq, drainDone,
       drainSatisfiedTicket, inFlightTick, inFlightState, inFlightPages,
       inFlightDrain, lastSettledPages
     >>

SendReply ==
  /\ drainReq < 2
  /\ drainReq' = drainReq + 1
  /\ lastSettledClean' = FALSE
  /\ UNCHANGED <<
       activeTick, committedReplies, loadingMore, pendingTarget, drainDone,
       drainSatisfiedTicket, inFlightTick, inFlightState, inFlightPages,
       inFlightDrain, page2TargetRequested, lastSettledPages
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
       committedReplies, drainReq, drainDone, drainSatisfiedTicket,
       page2TargetRequested, lastSettledPages
     >>

ResolveRefreshOk ==
  /\ inFlightState = "fetching"
  /\ inFlightState' = "resolved"
  /\ pendingTarget' = pendingTarget
  /\ drainDone' = drainDone
  /\ UNCHANGED <<
       activeTick, committedReplies, loadingMore, drainReq,
       drainSatisfiedTicket, inFlightTick, inFlightPages, inFlightDrain,
       page2TargetRequested, lastSettledClean, lastSettledPages
     >>

ResolveRefreshPageErr ==
  /\ inFlightState = "fetching"
  /\ inFlightPages = 2
  /\ inFlightState' = "page_err"
  /\ inFlightPages' = 1
  /\ inFlightDrain' = 0
  /\ UNCHANGED <<
       activeTick, committedReplies, loadingMore, pendingTarget,
       drainReq, drainDone, drainSatisfiedTicket, inFlightTick,
       page2TargetRequested, lastSettledClean, lastSettledPages
     >>

ResolveRefreshFetchErr ==
  /\ inFlightState = "fetching"
  /\ inFlightState' = "fetch_err"
  /\ inFlightPages' = 0
  /\ inFlightDrain' = 0
  /\ UNCHANGED <<
       activeTick, committedReplies, loadingMore, pendingTarget,
       drainReq, drainDone, drainSatisfiedTicket, inFlightTick,
       page2TargetRequested, lastSettledClean, lastSettledPages
     >>

CommitRefresh ==
  /\ inFlightTick = activeTick
  /\ \/ /\ inFlightState = "resolved"
        /\ committedReplies' = inFlightPages
        /\ pendingTarget' = IF inFlightPages = 2 THEN 0 ELSE pendingTarget
        /\ drainDone' =
             IF inFlightPages = 2 /\ inFlightDrain > drainDone /\ inFlightDrain <= drainReq
               THEN inFlightDrain
               ELSE drainDone
        /\ drainSatisfiedTicket' =
             IF inFlightPages = 2 /\ inFlightDrain > drainSatisfiedTicket /\ inFlightDrain <= drainReq
               THEN inFlightDrain
               ELSE drainSatisfiedTicket
        /\ page2TargetRequested' = (page2TargetRequested \/ (inFlightPages = 2))
        /\ inFlightState' = "idle"
        /\ lastSettledClean' = TRUE
        /\ lastSettledPages' = inFlightPages
     \/ /\ inFlightState = "page_err"
        /\ committedReplies' = inFlightPages
        /\ pendingTarget' = pendingTarget
        /\ drainDone' = drainDone
        /\ drainSatisfiedTicket' = drainSatisfiedTicket
        /\ page2TargetRequested' = page2TargetRequested
        /\ inFlightState' = "idle"
        /\ lastSettledClean' = FALSE
        /\ lastSettledPages' = lastSettledPages
     \/ /\ inFlightState = "fetch_err"
        /\ committedReplies' = committedReplies
        /\ pendingTarget' = pendingTarget
        /\ drainDone' = drainDone
        /\ drainSatisfiedTicket' = drainSatisfiedTicket
        /\ page2TargetRequested' = page2TargetRequested
        /\ inFlightState' = "idle"
        /\ lastSettledClean' = FALSE
        /\ lastSettledPages' = lastSettledPages
  /\ UNCHANGED <<
       activeTick, loadingMore, drainReq,
       inFlightTick, inFlightPages, inFlightDrain
     >>

Done ==
  /\ activeTick = 3
  /\ inFlightState = "idle"
  /\ UNCHANGED vars

Next ==
  \/ LoadMoreClick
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
  /\ drainSatisfiedTicket \in DrainTickets
  /\ inFlightTick \in Ticks
  /\ inFlightState \in FetchStates
  /\ inFlightPages \in 0..2
  /\ inFlightDrain \in DrainTickets
  /\ page2TargetRequested \in BOOLEAN
  /\ lastSettledClean \in BOOLEAN
  /\ lastSettledPages \in Pages

DrainTicketBound ==
  drainDone <= drainReq

LoadMoreTargetPreserved ==
  (page2TargetRequested /\ committedReplies < 2 /\ ~loadingMore)
    => (pendingTarget = 2)

DrainObligationPreserved ==
  drainDone <= drainSatisfiedTicket

NoPageDropOnCleanCommit ==
  (lastSettledClean /\ (page2TargetRequested \/ drainReq > 0) /\ drainDone = drainReq)
    => (committedReplies = 2 /\ lastSettledPages = 2)

ThreadDrawerRefreshSafety ==
  /\ DrainTicketBound
  /\ LoadMoreTargetPreserved
  /\ DrainObligationPreserved
  /\ NoPageDropOnCleanCommit
====
