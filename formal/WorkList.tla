---- MODULE WorkList ----
EXTENDS Naturals, FiniteSets

CONSTANTS Items, Window, QuietAfter

VARIABLES status, changedAt, clock, members, page, offer, renewedFrom, refused

vars == <<status, changedAt, clock, members, page, offer, renewedFrom, refused>>

People == {"requester", "holder", "other"}
Groups == {"needs_you", "in_progress", "silent", "waits_for_others", "not_started", "finished", "closed"}
Statuses == {"requested", "accepted", "question", "sent_back", "submitted", "completed", "declined"}
Actions == {"accept", "decline", "respond", "ask_input", "provide_input", "complete", "return"}

WaitsFor(s) ==
  CASE s \in {"requested", "sent_back"} -> "holder"
    [] s \in {"question", "submitted"} -> "requester"
    [] OTHER -> "nobody"

GroupOf(person, s, age) ==
  CASE WaitsFor(s) = person -> "needs_you"
    [] s = "accepted" /\ age < QuietAfter -> "in_progress"
    [] s = "accepted" /\ age >= QuietAfter -> "silent"
    [] s \in {"question", "sent_back", "submitted"} /\ WaitsFor(s) # person -> "waits_for_others"
    [] s = "requested" /\ WaitsFor(s) # person -> "not_started"
    [] s = "completed" -> "finished"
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

NoPage == [reader |-> "nobody", isMember |-> FALSE, rows |-> [g \in Groups |-> {}], counts |-> [g \in Groups |-> 0], status |-> [i \in Items |-> "requested"], changedAt |-> [i \in Items |-> 0], readAt |-> 0]
NoOffer == [person |-> "nobody", item |-> "none", actions |-> {}]

InGroup(person, g) == {i \in Items : GroupOf(person, status[i], clock - changedAt[i]) = g}
IsNewer(i, j) == changedAt[i] > changedAt[j]
Newest(person, g) == {i \in InGroup(person, g) : Cardinality({j \in InGroup(person, g) : IsNewer(j, i)}) < Window}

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
       rows |-> [g \in Groups |-> IF person \in members THEN Newest(person, g) ELSE {}],
       counts |-> [g \in Groups |-> IF person \in members THEN Cardinality(InGroup(person, g)) ELSE 0],
       status |-> status,
       changedAt |-> changedAt,
       readAt |-> clock]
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

TimePasses ==
  /\ clock < 5
  /\ clock' = clock + 1
  /\ renewedFrom' = {}
  /\ UNCHANGED <<status, changedAt, members, page, offer, refused>>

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
  \/ TimePasses
  \/ Rest

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ status \in [Items -> Statuses]
  /\ clock \in Cardinality(Items)..5
  /\ members \subseteq People
  /\ offer.actions \subseteq Actions
  /\ Cardinality(renewedFrom) <= 1
  /\ refused \in BOOLEAN

WasInGroup(g) == {i \in Items : GroupOf(page.reader, page.status[i], page.readAt - page.changedAt[i]) = g}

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

OnlyCompletedIsFinished ==
  page.isMember => \A i \in WasInGroup("finished") : page.status[i] = "completed"

NeedsYouWaitsForTheReader ==
  page.isMember => \A i \in Items : (i \in WasInGroup("needs_you")) <=> (WaitsFor(page.status[i]) = page.reader)

EachItemHasOneGroup ==
  page.isMember => \A i \in Items : Cardinality({g \in Groups : i \in WasInGroup(g)}) = 1

OfferIsAccepted == ~refused
====
