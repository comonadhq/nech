---- MODULE WorkList ----
EXTENDS Naturals, FiniteSets

CONSTANTS Items, Window

VARIABLES status, changedAt, clock, members, page, offer, renewedFrom, refused

vars == <<status, changedAt, clock, members, page, offer, renewedFrom, refused>>

People == {"requester", "holder", "other"}
Groups == {"requested", "in_progress", "needs_input", "in_review", "done", "closed"}
Statuses == {"requested", "accepted", "question", "sent_back", "submitted", "completed", "declined"}
Actions == {"accept", "decline", "respond", "ask_input", "provide_input", "complete", "return"}

GroupOf(s) ==
  CASE s = "requested" -> "requested"
    [] s = "accepted" -> "in_progress"
    [] s \in {"question", "sent_back"} -> "needs_input"
    [] s = "submitted" -> "in_review"
    [] s = "completed" -> "done"
    [] s = "declined" -> "closed"

Allowed(person, s) ==
  CASE person = "holder" /\ s = "requested" -> {"accept", "decline", "respond"}
    [] person = "holder" /\ s = "accepted" -> {"respond", "ask_input"}
    [] person = "holder" /\ s \in {"question", "sent_back"} -> {"respond"}
    [] person = "requester" /\ s = "question" -> {"provide_input"}
    [] person = "requester" /\ s = "submitted" -> {"complete", "return"}
    [] OTHER -> {}

After(action) ==
  CASE action = "accept" -> "accepted"
    [] action = "decline" -> "declined"
    [] action = "respond" -> "submitted"
    [] action = "ask_input" -> "question"
    [] action = "provide_input" -> "accepted"
    [] action = "complete" -> "completed"
    [] action = "return" -> "sent_back"

NoPage == [reader |-> "nobody", isMember |-> FALSE, rows |-> [g \in Groups |-> {}], counts |-> [g \in Groups |-> 0], status |-> [i \in Items |-> "requested"], changedAt |-> [i \in Items |-> 0]]
NoOffer == [person |-> "nobody", item |-> "none", actions |-> {}]

InGroup(g) == {i \in Items : GroupOf(status[i]) = g}
IsNewer(i, j) == changedAt[i] > changedAt[j]
Newest(g) == {i \in InGroup(g) : Cardinality({j \in InGroup(g) : IsNewer(j, i)}) < Window}

Init ==
  /\ status = [i \in Items |-> "requested"]
  /\ changedAt \in {f \in [Items -> 1..Cardinality(Items)] : \A i, j \in Items : i # j => f[i] # f[j]}
  /\ clock = Cardinality(Items)
  /\ members = People
  /\ page = NoPage
  /\ offer = NoOffer
  /\ renewedFrom = {}
  /\ refused = FALSE

ReadPage(person) ==
  /\ page' = [reader |-> person,
       isMember |-> person \in members,
       rows |-> [g \in Groups |-> IF person \in members THEN Newest(g) ELSE {}],
       counts |-> [g \in Groups |-> IF person \in members THEN Cardinality(InGroup(g)) ELSE 0],
       status |-> status,
       changedAt |-> changedAt]
  /\ renewedFrom' = {}
  /\ UNCHANGED <<status, changedAt, clock, members, offer, refused>>

OpenItem(person, item) ==
  /\ person \in members
  /\ offer' = [person |-> person, item |-> item, actions |-> Allowed(person, status[item])]
  /\ UNCHANGED <<status, changedAt, clock, members, page, renewedFrom, refused>>

Press(action) ==
  /\ action \in offer.actions
  /\ clock < 5
  /\ LET item == offer.item
         isPermitted == offer.person \in members /\ action \in Allowed(offer.person, status[item])
     IN /\ refused' = (refused \/ ~isPermitted)
        /\ status' = IF isPermitted THEN [status EXCEPT ![item] = After(action)] ELSE status
        /\ changedAt' = IF isPermitted THEN [changedAt EXCEPT ![item] = clock + 1] ELSE changedAt
        /\ clock' = clock + 1
  /\ offer' = NoOffer
  /\ renewedFrom' = {}
  /\ UNCHANGED <<members, page>>

RenewLease(item) ==
  /\ status[item] = "accepted"
  /\ changedAt' = changedAt
  /\ renewedFrom' = {changedAt}
  /\ UNCHANGED <<status, clock, members, page, offer, refused>>

LeaveChat(person) ==
  /\ person \in members
  /\ person = "other"
  /\ members' = members \ {person}
  /\ offer' = NoOffer
  /\ UNCHANGED <<status, changedAt, clock, page, renewedFrom, refused>>

Rest == UNCHANGED vars

Next ==
  \/ \E person \in People : ReadPage(person)
  \/ \E person \in People, item \in Items : OpenItem(person, item)
  \/ \E action \in Actions : Press(action)
  \/ \E item \in Items : RenewLease(item)
  \/ \E person \in People : LeaveChat(person)
  \/ Rest

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ status \in [Items -> Statuses]
  /\ clock \in Cardinality(Items)..5
  /\ members \subseteq People
  /\ offer.actions \subseteq Actions
  /\ Cardinality(renewedFrom) <= 1
  /\ refused \in BOOLEAN

WasInGroup(g) == {i \in Items : GroupOf(page.status[i]) = g}

OnlyMembersSeeItems ==
  ~page.isMember => \A g \in Groups : page.rows[g] = {} /\ page.counts[g] = 0

CountsEqualItems ==
  page.isMember => \A g \in Groups : page.counts[g] = Cardinality(WasInGroup(g))

WindowHasTheNewest ==
  page.isMember => \A g \in Groups :
    /\ page.rows[g] \subseteq WasInGroup(g)
    /\ Cardinality(page.rows[g]) = IF page.counts[g] < Window THEN page.counts[g] ELSE Window
    /\ \A shown \in page.rows[g], hidden \in WasInGroup(g) \ page.rows[g] : page.changedAt[shown] > page.changedAt[hidden]

RenewalKeepsThePlace == \A times \in renewedFrom : times = changedAt

OnlyCompletedIsDone ==
  \A i \in Items : (GroupOf(status[i]) = "done") <=> (status[i] = "completed")

OfferIsAccepted == ~refused
====
