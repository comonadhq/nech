---- MODULE WaitlistConsent ----
EXTENDS Naturals, Sequences, FiniteSets

MaxNow == 3
Day == 2
DailyBudget == 1
Listed == "listed"
Stranger == "stranger"
Addresses == {Listed, Stranger}
Presses == {1}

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

NoForm == [
  phase |-> "idle",
  claim |-> Nothing,
  standing |-> "unread",
  readMarker |-> Nothing,
  calls |-> <<>>,
  refused |-> FALSE,
  broughtBack |-> FALSE
]

VARIABLES
  now,
  signup,
  charges,
  emails,
  contactExists,
  marker,
  press,
  form,
  applied,
  confirmed,
  left,
  consentedClaims,
  newerMarkerLost

mailing == <<signup, charges, emails>>
contact == <<contactExists, marker, applied, left>>
history == <<consentedClaims, newerMarkerLost>>
vars == <<now, mailing, contact, press, form, confirmed, history>>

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
  /\ consentedClaims \subseteq Times
  /\ newerMarkerLost \in BOOLEAN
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
  /\ form.phase \in {"idle", "admitted", "applying"}
  /\ form.claim \in OptionalTimes
  /\ form.standing \in {"unread", "left", "not_left"}
  /\ form.readMarker \in OptionalTimes
  /\ Len(form.calls) \in 0..LongestPlan
  /\ \A index \in 1..Len(form.calls) : form.calls[index] \in Calls
  /\ form.refused \in BOOLEAN
  /\ form.broughtBack \in BOOLEAN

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
  /\ consentedClaims = {}
  /\ newerMarkerLost = FALSE
  /\ press = [p \in Presses |-> NoPress]
  /\ form = NoForm

Tick ==
  /\ now < MaxNow
  /\ now' = now + 1
  /\ UNCHANGED <<mailing, contact, press, form, confirmed, history>>

ReserveEmail(address) ==
  /\ signup[address] = Nothing
  /\ IF charges[now \div Day] < DailyBudget
       THEN /\ charges' = [charges EXCEPT ![now \div Day] = @ + 1]
            /\ signup' = [signup EXCEPT ![address] = now]
       ELSE UNCHANGED <<charges, signup>>
  /\ UNCHANGED <<now, emails, contact, press, form, confirmed, history>>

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
  /\ UNCHANGED <<now, contact, press, form, confirmed, history>>

MailedClaims == {email.claim : email \in {sent \in emails : sent.address = Listed}}

ReceiveRequest(p, method, sealed, claim) ==
  /\ press[p].phase = "idle"
  /\ sealed => claim \in MailedClaims
  /\ method = "POST"
  /\ sealed
  /\ now - claim < Day
  /\ press' = [press EXCEPT ![p] = [NoPress EXCEPT
              !.phase = "admitted",
              !.method = method,
              !.sealed = sealed,
              !.inTime = (now < claim + Day),
              !.claim = claim,
              !.afterLeaving = (left /\
                (claim \in confirmed \/ "marker" \in applied[claim])),
              !.markerStored = ("marker" \in applied[claim])]]
  /\ UNCHANGED <<now, mailing, contact, form, confirmed, history>>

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
  /\ UNCHANGED <<now, mailing, contact, form, confirmed, history>>

FailContactRead(p) ==
  /\ press[p].phase = "admitted"
  /\ press' = [press EXCEPT ![p] = NoPress]
  /\ UNCHANGED <<now, mailing, contact, form, confirmed, history>>

ConfirmedFresh(p) ==
  press[p].method = "POST" /\ press[p].sealed /\ press[p].inTime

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
               /\ newerMarkerLost' =
                    (newerMarkerLost \/ (call \in MarkerCalls /\ claim < marker))
               /\ consentedClaims' =
                    IF ConfirmedFresh(p)
                      THEN consentedClaims \cup {claim}
                      ELSE consentedClaims
          ELSE UNCHANGED <<contact, history>>
     /\ press' = [press EXCEPT
          ![p].calls = IF outcome = "written" THEN Tail(@) ELSE <<>>,
          ![p].refused = (@ \/ outcome # "written")]
  /\ UNCHANGED <<now, mailing, form, confirmed>>

AnswerConfirm(p) ==
  /\ press[p].phase = "applying"
  /\ press[p].calls = <<>>
  /\ confirmed' =
       IF press[p].refused THEN confirmed ELSE confirmed \cup {press[p].claim}
  /\ press' = [press EXCEPT ![p] = NoPress]
  /\ UNCHANGED <<now, mailing, contact, form, history>>

ReceiveForm ==
  /\ form.phase = "idle"
  /\ form' = [NoForm EXCEPT !.phase = "admitted", !.claim = now]
  /\ UNCHANGED <<now, mailing, contact, press, confirmed, history>>

PlanForm ==
  /\ form.phase = "admitted"
  /\ LET calls ==
           IF ~contactExists
             THEN <<"create_contact", "send_event">>
           ELSE IF left \/ marker # Nothing
             THEN <<>>
           ELSE <<"add_segment", "opt_in_topic", "patch_contact", "send_event">>
     IN
     form' =
       IF calls = <<>>
         THEN NoForm
         ELSE [form EXCEPT
           !.phase = "applying",
           !.standing = IF left THEN "left" ELSE "not_left",
           !.readMarker = marker,
           !.calls = calls]
  /\ UNCHANGED <<now, mailing, contact, press, confirmed, history>>

FailFormRead ==
  /\ form.phase = "admitted"
  /\ form' = NoForm
  /\ UNCHANGED <<now, mailing, contact, press, confirmed, history>>

ApplyFormCall(outcome) ==
  /\ form.phase = "applying"
  /\ LET call == Head(form.calls)
         rest == IF outcome = "written" THEN Tail(form.calls) ELSE <<>>
     IN
     /\ IF outcome \in TakesEffect
          THEN /\ applied' = [applied EXCEPT ![form.claim] = @ \cup EffectsOf(call)]
               /\ contactExists' = (contactExists \/ call = "create_contact")
               /\ marker' = IF call \in MarkerCalls THEN form.claim ELSE marker
               /\ left' = left
               /\ newerMarkerLost' =
                    (newerMarkerLost \/ (call \in MarkerCalls /\ form.claim < marker))
               /\ consentedClaims' =
                    IF form.standing = "not_left"
                      THEN consentedClaims \cup {form.claim}
                      ELSE consentedClaims
          ELSE UNCHANGED <<contact, history>>
     /\ form' =
          IF rest = <<>> /\ (left => left')
            THEN NoForm
            ELSE [form EXCEPT
              !.calls = rest,
              !.refused = (@ \/ outcome # "written"),
              !.broughtBack = (left /\ ~left')]
  /\ UNCHANGED <<now, mailing, press, confirmed>>

Leave ==
  /\ contactExists
  /\ left' = TRUE
  /\ UNCHANGED <<now, mailing, contactExists, marker, applied, press, form, confirmed, history>>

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
  \/ ReceiveForm
  \/ PlanForm
  \/ FailFormRead
  \/ \E outcome \in Outcomes : ApplyFormCall(outcome)

Spec == Init /\ [][Next]_vars

PendingCalls(p) == {press[p].calls[index] : index \in 1..Len(press[p].calls)}

WL1WritesNeedConsent ==
  /\ \A p \in Presses :
       press[p].phase # "idle" => ConfirmedFresh(p)
  /\ \A claim \in Times : applied[claim] # {} => claim \in consentedClaims

WL2OptInNeedsNewerClaim ==
  \A p \in Presses :
    PendingCalls(p) \cap SubscribingCalls # {} => press[p].readMarker < press[p].claim

WL2LeftPersonStaysOut ==
  ~newerMarkerLost =>
    \A p \in Presses :
      press[p].afterLeaving => PendingCalls(p) \cap SubscribingCalls = {}

FormNeverBringsBackALeaver ==
  /\ form.standing = "left" => form.calls = <<>>
  /\ ~form.broughtBack

FormWritesOnlyOnce ==
  form.readMarker # Nothing => form.calls = <<>>

L4FirstRefusalStopsPlan ==
  /\ \A p \in Presses : press[p].refused => press[p].calls = <<>>
  /\ form.refused => form.calls = <<>>

L4MarkerIsLastContactWrite ==
  \A claim \in Times :
    /\ "marker" \in applied[claim] => {"segment", "opt_in"} \subseteq applied[claim]
    /\ "event" \in applied[claim] => "marker" \in applied[claim]

L4RetrySendsOnlyEvent ==
  /\ ~newerMarkerLost =>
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

WaitlistConsentSafety ==
  /\ TypeOK
  /\ WL1WritesNeedConsent
  /\ WL2OptInNeedsNewerClaim
  /\ WL2LeftPersonStaysOut
  /\ FormNeverBringsBackALeaver
  /\ FormWritesOnlyOnce
  /\ L4FirstRefusalStopsPlan
  /\ L4MarkerIsLastContactWrite
  /\ L4RetrySendsOnlyEvent
  /\ WL3OneEmailInADay
  /\ WL3DailyBudgetHolds
====
