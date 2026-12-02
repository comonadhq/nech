---- MODULE B01Gates ----
EXTENDS Naturals

CONSTANTS MaxLegs

VARIABLES phase, hasDisallowed, remainingLegs, failedLegs

vars == <<phase, hasDisallowed, remainingLegs, failedLegs>>

Phases == {"init", "gates", "pass", "fail"}

TypeOK ==
  /\ phase \in Phases
  /\ hasDisallowed \in BOOLEAN
  /\ remainingLegs \in 0..MaxLegs
  /\ failedLegs \in 0..MaxLegs

NoDisallowedPass ==
  (phase = "pass") => ~hasDisallowed

AllLegsRunBeforeExit ==
  (phase \in {"pass", "fail"} /\ ~hasDisallowed) => (remainingLegs = 0)

Init ==
  /\ phase = "init"
  /\ hasDisallowed \in BOOLEAN
  /\ remainingLegs = MaxLegs
  /\ failedLegs = 0

CheckLicensesAllow ==
  /\ phase = "init"
  /\ ~hasDisallowed
  /\ phase' = "gates"
  /\ UNCHANGED <<hasDisallowed, remainingLegs, failedLegs>>

CheckLicensesReject ==
  /\ phase = "init"
  /\ hasDisallowed
  /\ phase' = "fail"
  /\ UNCHANGED <<hasDisallowed, remainingLegs, failedLegs>>

RunPassingLeg ==
  /\ phase = "gates"
  /\ remainingLegs > 0
  /\ remainingLegs' = remainingLegs - 1
  /\ UNCHANGED <<phase, hasDisallowed, failedLegs>>

RunFailingLeg ==
  /\ phase = "gates"
  /\ remainingLegs > 0
  /\ remainingLegs' = remainingLegs - 1
  /\ failedLegs' = failedLegs + 1
  /\ UNCHANGED <<phase, hasDisallowed>>

FinishPass ==
  /\ phase = "gates"
  /\ remainingLegs = 0
  /\ failedLegs = 0
  /\ phase' = "pass"
  /\ UNCHANGED <<hasDisallowed, remainingLegs, failedLegs>>

FinishFail ==
  /\ phase = "gates"
  /\ remainingLegs = 0
  /\ failedLegs > 0
  /\ phase' = "fail"
  /\ UNCHANGED <<hasDisallowed, remainingLegs, failedLegs>>

StutterDone ==
  /\ phase \in {"pass", "fail"}
  /\ UNCHANGED vars

Next ==
  \/ CheckLicensesAllow
  \/ CheckLicensesReject
  \/ RunPassingLeg
  \/ RunFailingLeg
  \/ FinishPass
  \/ FinishFail
  \/ StutterDone

Spec ==
  /\ Init
  /\ [][Next]_vars
  /\ WF_vars(CheckLicensesAllow)
  /\ WF_vars(CheckLicensesReject)
  /\ WF_vars(RunPassingLeg)
  /\ WF_vars(RunFailingLeg)
  /\ WF_vars(FinishPass)
  /\ WF_vars(FinishFail)

Terminates ==
  <>(phase \in {"pass", "fail"})

====
