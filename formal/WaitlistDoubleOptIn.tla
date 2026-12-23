---- MODULE WaitlistDoubleOptIn ----
EXTENDS Naturals, Sequences, FiniteSets

MaxNow == 3
Day == 2
DailyBudget == 1
Listed == "listed"
Stranger == "stranger"
Addresses == {Listed, Stranger}
Presses == {1, 2}

Nothing == 0
Times == 1..MaxNow
OptionalTimes == 0..MaxNow
BudgetDays == 0..(MaxNow \div Day)
Methods == {"GET", "POST"}
Outcomes == {"written", "refused", "lost_before_effect", "lost_after_effect"}
TakesEffect == {"written", "lost_after_effect"}
Effects == {"segment", "opt_in", "marker", "event"}
ContactCalls == {"create_contact", "add_segment", "opt_in_topic", "patch_contact"}
SubscribingCalls == {"create_contact", "opt_in_topic", "patch_contact"}
MarkerCalls == {"create_contact", "patch_contact"}
Calls == ContactCalls \cup {"send_event"}
LongestPlan == 4

EffectsOf(call) ==
  CASE call = "create_contact" -> {"segment", "opt_in", "marker"}
    [] call = "add_segment" -> {"segment"}
    [] call = "opt_in_topic" -> {"opt_in"}
    [] call = "patch_contact" -> {"marker"}
    [] call = "send_event" -> {"event"}

NoPress == [
  phase |-> "idle",
  method |-> "none",
  sealed |-> FALSE,
  inTime |-> FALSE,
  claim |-> Nothing,
  readMarker |-> Nothing,
  calls |-> <<>>,
  refused |-> FALSE,
  afterLeaving |-> FALSE,
  markerStored |-> FALSE
]

VARIABLES
  now,
  signup,
  charges,
  emails,
  contactExists,
  marker,
  press,
  applied,
  confirmed,
  left,
  admittedClaims,
  claimsOverlapped

mailing == <<signup, charges, emails>>
contact == <<contactExists, marker, applied, left>>
history == <<admittedClaims, claimsOverlapped>>
vars == <<now, mailing, contact, press, confirmed, history>>

TypeOK ==
  /\ now \in Times
  /\ signup \in [Addresses -> OptionalTimes]
  /\ charges \in [BudgetDays -> 0..DailyBudget]
  /\ emails \subseteq [address : Addresses, claim : Times, acceptedAt : Times]
  /\ contactExists \in BOOLEAN
  /\ marker \in OptionalTimes
  /\ applied \in [Times -> SUBSET Effects]
  /\ confirmed \subseteq Times
  /\ left \in BOOLEAN
  /\ admittedClaims \subseteq Times
  /\ claimsOverlapped \in BOOLEAN
  /\ \A p \in Presses :
       /\ press[p].phase \in {"idle", "admitted", "applying"}
       /\ press[p].method \in Methods \cup {"none"}
       /\ press[p].sealed \in BOOLEAN
       /\ press[p].inTime \in BOOLEAN
       /\ press[p].claim \in OptionalTimes
       /\ press[p].readMarker \in OptionalTimes
       /\ Len(press[p].calls) \in 0..LongestPlan
       /\ \A index \in 1..Len(press[p].calls) : press[p].calls[index] \in Calls
       /\ press[p].refused \in BOOLEAN
       /\ press[p].afterLeaving \in BOOLEAN
       /\ press[p].markerStored \in BOOLEAN

Init ==
  /\ now = 1
  /\ signup = [address \in Addresses |-> Nothing]
  /\ charges = [day \in BudgetDays |-> 0]
  /\ emails = {}
  /\ contactExists \in BOOLEAN
  /\ marker = Nothing
  /\ applied = [claim \in Times |-> {}]
  /\ confirmed = {}
  /\ left = FALSE
  /\ admittedClaims = {}
  /\ claimsOverlapped = FALSE
  /\ press = [p \in Presses |-> NoPress]

Tick ==
  /\ now < MaxNow
  /\ now' = now + 1
  /\ UNCHANGED <<mailing, contact, press, confirmed, history>>

ReserveEmail(address) ==
  /\ signup[address] = Nothing
  /\ IF charges[now \div Day] < DailyBudget
       THEN /\ charges' = [charges EXCEPT ![now \div Day] = @ + 1]
            /\ signup' = [signup EXCEPT ![address] = now]
       ELSE UNCHANGED <<charges, signup>>
  /\ UNCHANGED <<now, emails, contact, press, confirmed, history>>

SendEmail(address, outcome) ==
  /\ signup[address] # Nothing
  /\ LET keyHeld == \E email \in emails :
           email.address = address /\ now - email.acceptedAt < Day
         duplicate == keyHeld /\ outcome = "written"
         day == signup[address] \div Day
     IN
     /\ emails' =
          IF outcome \in TakesEffect /\ ~keyHeld
            THEN emails \cup
                   {[address |-> address, claim |-> signup[address], acceptedAt |-> now]}
            ELSE emails
     /\ charges' =
          IF duplicate \/ outcome = "refused"
            THEN [charges EXCEPT ![day] = @ - 1]
            ELSE charges
  /\ signup' = [signup EXCEPT ![address] = Nothing]
  /\ UNCHANGED <<now, contact, press, confirmed, history>>

MailedClaims == {email.claim : email \in {sent \in emails : sent.address = Listed}}

ReceiveRequest(p, method, sealed, claim) ==
  /\ press[p].phase = "idle"
  /\ sealed => claim \in MailedClaims
  /\ IF /\ method = "POST"
        /\ sealed
        /\ now - claim < Day
       THEN /\ press' = [press EXCEPT ![p] = [NoPress EXCEPT
                 !.phase = "admitted",
                 !.method = method,
                 !.sealed = sealed,
                 !.inTime = (now < claim + Day),
                 !.claim = claim,
                 !.afterLeaving = (left /\
                   (claim \in confirmed \/ "marker" \in applied[claim])),
                 !.markerStored = ("marker" \in applied[claim])]]
            /\ admittedClaims' = admittedClaims \cup {claim}
            /\ claimsOverlapped' = (claimsOverlapped \/ \E other \in Presses :
                 press[other].phase # "idle" /\ press[other].claim # claim)
       ELSE UNCHANGED <<press, history>>
  /\ UNCHANGED <<now, mailing, contact, confirmed>>

PlanConfirm(p) ==
  /\ press[p].phase = "admitted"
  /\ press' = [press EXCEPT
       ![p].phase = "applying",
       ![p].readMarker = marker,
       ![p].calls =
         IF ~contactExists
           THEN <<"create_contact", "send_event">>
         ELSE IF marker = Nothing \/ marker < press[p].claim
           THEN <<"add_segment", "opt_in_topic", "patch_contact", "send_event">>
         ELSE IF marker = press[p].claim
           THEN <<"send_event">>
         ELSE <<>>]
  /\ UNCHANGED <<now, mailing, contact, confirmed, history>>

FailContactRead(p) ==
  /\ press[p].phase = "admitted"
  /\ press' = [press EXCEPT ![p] = NoPress]
  /\ UNCHANGED <<now, mailing, contact, confirmed, history>>

ApplyCall(p, outcome) ==
  /\ press[p].phase = "applying"
  /\ press[p].calls # <<>>
  /\ LET call == Head(press[p].calls)
         claim == press[p].claim
     IN
     /\ IF outcome \in TakesEffect
          THEN /\ applied' = [applied EXCEPT ![claim] = @ \cup EffectsOf(call)]
               /\ contactExists' = (contactExists \/ call = "create_contact")
               /\ marker' = IF call \in MarkerCalls THEN claim ELSE marker
               /\ left' = (left /\ call \notin SubscribingCalls)
          ELSE UNCHANGED contact
     /\ press' = [press EXCEPT
          ![p].calls = IF outcome = "written" THEN Tail(@) ELSE <<>>,
          ![p].refused = (@ \/ outcome # "written")]
  /\ UNCHANGED <<now, mailing, confirmed, history>>

AnswerConfirm(p) ==
  /\ press[p].phase = "applying"
  /\ press[p].calls = <<>>
  /\ confirmed' =
       IF press[p].refused THEN confirmed ELSE confirmed \cup {press[p].claim}
  /\ press' = [press EXCEPT ![p] = NoPress]
  /\ UNCHANGED <<now, mailing, contact, history>>

Leave ==
  /\ contactExists
  /\ left' = TRUE
  /\ UNCHANGED <<now, mailing, contactExists, marker, applied, press, confirmed, history>>

Next ==
  \/ Tick
  \/ Leave
  \/ \E address \in Addresses :
       \/ ReserveEmail(address)
       \/ \E outcome \in Outcomes : SendEmail(address, outcome)
  \/ \E p \in Presses :
       \/ \E method \in Methods, sealed \in BOOLEAN, claim \in Times :
            ReceiveRequest(p, method, sealed, claim)
       \/ PlanConfirm(p)
       \/ FailContactRead(p)
       \/ \E outcome \in Outcomes : ApplyCall(p, outcome)
       \/ AnswerConfirm(p)

Spec == Init /\ [][Next]_vars

PendingCalls(p) == {press[p].calls[index] : index \in 1..Len(press[p].calls)}

WL1WritesNeedFreshConfirm ==
  /\ \A p \in Presses :
       press[p].phase # "idle" =>
         press[p].method = "POST" /\ press[p].sealed /\ press[p].inTime
  /\ \A claim \in Times : applied[claim] # {} => claim \in admittedClaims

WL2OptInNeedsNewerClaim ==
  \A p \in Presses :
    PendingCalls(p) \cap SubscribingCalls # {} => press[p].readMarker < press[p].claim

WL2LeftPersonStaysOut ==
  ~claimsOverlapped =>
    \A p \in Presses :
      press[p].afterLeaving => PendingCalls(p) \cap SubscribingCalls = {}

L4FirstRefusalStopsPlan ==
  \A p \in Presses : press[p].refused => press[p].calls = <<>>

L4MarkerIsLastContactWrite ==
  \A claim \in Times :
    /\ "marker" \in applied[claim] => {"segment", "opt_in"} \subseteq applied[claim]
    /\ "event" \in applied[claim] => "marker" \in applied[claim]

L4RetrySendsOnlyEvent ==
  /\ ~claimsOverlapped =>
       \A p \in Presses :
         press[p].markerStored => PendingCalls(p) \cap ContactCalls = {}
  /\ \A claim \in confirmed :
       \/ applied[claim] = Effects
       \/ \E newer \in Times : newer > claim /\ "marker" \in applied[newer]

WL3OneEmailInADay ==
  \A first, second \in emails :
    (first # second /\ first.address = second.address) =>
      \/ first.acceptedAt + Day <= second.acceptedAt
      \/ second.acceptedAt + Day <= first.acceptedAt

WL3DailyBudgetHolds ==
  \A day \in BudgetDays :
    Cardinality({email \in emails : email.claim \div Day = day}) <= DailyBudget

WaitlistDoubleOptInSafety ==
  /\ WL1WritesNeedFreshConfirm
  /\ WL2OptInNeedsNewerClaim
  /\ WL2LeftPersonStaysOut
  /\ L4FirstRefusalStopsPlan
  /\ L4MarkerIsLastContactWrite
  /\ L4RetrySendsOnlyEvent
  /\ WL3OneEmailInADay
  /\ WL3DailyBudgetHolds
====
