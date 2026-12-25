---- MODULE AgentReports ----
EXTENDS Naturals

CONSTANTS Tags, Words

VARIABLES newest, latest, sender, mentions, words, quiet, facts, group, open, place, shown, pending, stored, entry

vars == <<newest, latest, sender, mentions, words, quiet, facts, group, open, place, shown, pending, stored, entry>>

Groups == {"needs_you", "in_progress", "quiet", "finished"}
Stored == [newest |-> newest, latest |-> latest, sender |-> sender, mentions |-> mentions, words |-> words, quiet |-> quiet]

Init ==
  /\ newest = "work"
  /\ latest = "work"
  /\ sender = "ai"
  /\ mentions = FALSE
  /\ words = "plain"
  /\ quiet = FALSE
  /\ facts = Stored
  /\ group = "in_progress"
  /\ open = FALSE
  /\ place = "in_progress"
  /\ shown = "in_progress"
  /\ pending = FALSE
  /\ stored = 0
  /\ entry = "home"

NeedsViewer(f) == f.sender = "ai" /\ (f.mentions \/ f.newest = "ask")

Classify(f) ==
  CASE NeedsViewer(f) -> "needs_you"
    [] ~NeedsViewer(f) /\ f.latest = "final" -> "finished"
    [] ~NeedsViewer(f) /\ f.latest # "final" /\ f.quiet -> "quiet"
    [] ~NeedsViewer(f) /\ f.latest # "final" /\ ~f.quiet -> "in_progress"

AiPosts(tag, mention, text) ==
  /\ newest' = tag
  /\ latest' = IF tag = "none" THEN latest ELSE tag
  /\ sender' = "ai"
  /\ mentions' = mention
  /\ words' = text
  /\ quiet' = FALSE
  /\ UNCHANGED <<facts, group, open, place, shown, pending, stored, entry>>

PassDay ==
  /\ quiet' = TRUE
  /\ UNCHANGED <<newest, latest, sender, mentions, words, facts, group, open, place, shown, pending, stored, entry>>

ReadReports ==
  /\ facts' = Stored
  /\ group' = Classify(Stored)
  /\ UNCHANGED <<newest, latest, sender, mentions, words, quiet, open, place, shown, pending, stored, entry>>

RefreshList ==
  /\ shown' = IF open THEN shown ELSE group
  /\ UNCHANGED <<newest, latest, sender, mentions, words, quiet, facts, group, open, place, pending, stored, entry>>

OpenRow ==
  /\ ~open
  /\ open' = TRUE
  /\ place' = shown
  /\ entry' = "task"
  /\ UNCHANGED <<newest, latest, sender, mentions, words, quiet, facts, group, shown, pending, stored>>

ShowOrder ==
  /\ open
  /\ shown' = group
  /\ place' = group
  /\ UNCHANGED <<newest, latest, sender, mentions, words, quiet, facts, group, open, pending, stored, entry>>

CloseRow ==
  /\ open
  /\ open' = FALSE
  /\ entry' = "home"
  /\ shown' = group
  /\ UNCHANGED <<newest, latest, sender, mentions, words, quiet, facts, group, place, pending, stored>>

SendReply ==
  /\ open
  /\ pending' = TRUE
  /\ stored' = IF pending /\ stored = 1 THEN stored ELSE stored + 1
  /\ newest' = "none"
  /\ sender' = "viewer"
  /\ mentions' = FALSE
  /\ words' = "plain"
  /\ quiet' = FALSE
  /\ UNCHANGED <<latest, facts, group, open, place, shown, entry>>

ConfirmReply ==
  /\ pending
  /\ pending' = FALSE
  /\ stored' = 0
  /\ UNCHANGED <<newest, latest, sender, mentions, words, quiet, facts, group, open, place, shown, entry>>

Next ==
  \/ \E tag \in Tags, mention \in BOOLEAN, text \in Words : AiPosts(tag, mention, text)
  \/ PassDay
  \/ ReadReports
  \/ RefreshList
  \/ OpenRow
  \/ ShowOrder
  \/ CloseRow
  \/ SendReply
  \/ ConfirmReply

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ newest \in Tags
  /\ latest \in Tags \ {"none"}
  /\ sender \in {"ai", "viewer"}
  /\ mentions \in BOOLEAN
  /\ words \in Words
  /\ quiet \in BOOLEAN
  /\ group \in Groups
  /\ open \in BOOLEAN
  /\ place \in Groups
  /\ shown \in Groups
  /\ pending \in BOOLEAN
  /\ stored \in 0..3
  /\ entry \in {"home", "task"}

NeedIsRecorded == (group = "needs_you") <=> (facts.sender = "ai" /\ (facts.mentions \/ facts.newest = "ask"))

FinishedHasFinalTag == group = "finished" => facts.latest = "final"

OpenRowKeepsItsPlace == open => shown = place

OneReplyForEachText == stored <= 1

OpenTaskHasItsEntry == open => entry = "task"
====
