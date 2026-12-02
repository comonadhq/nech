---- MODULE B01Gates ----
EXTENDS Naturals

CONSTANTS NumLegs, LicenseLeg

VARIABLES phase, hasDisallowed, killed, nextLeg, failedLegs, skippedLegs

vars == <<phase, hasDisallowed, killed, nextLeg, failedLegs, skippedLegs>>

Phases == {"running", "pass", "fail"}

TypeOK ==
  /\ phase \in Phases
  /\ hasDisallowed \in BOOLEAN
  /\ killed \in BOOLEAN
  /\ nextLeg \in 1..(NumLegs + 1)
  /\ failedLegs \in 0..NumLegs
  /\ skippedLegs \in 0..NumLegs

NoDisallowedPass ==
  (phase = "pass") => ~hasDisallowed

AllLegsRunUnlessKilled ==
  (phase \in {"pass", "fail"}) =>
    (nextLeg = NumLegs + 1 /\ (~killed => skippedLegs = 0))

Init ==
  /\ phase = "running"
  /\ hasDisallowed \in BOOLEAN
  /\ killed = FALSE
  /\ nextLeg = 1
  /\ failedLegs = 0
  /\ skippedLegs = 0

RunOtherPass ==
  /\ phase = "running"
  /\ ~killed
  /\ nextLeg <= NumLegs
  /\ nextLeg /= LicenseLeg
  /\ nextLeg' = nextLeg + 1
  /\ UNCHANGED <<phase, hasDisallowed, killed, failedLegs, skippedLegs>>

RunOtherExitFail ==
  /\ phase = "running"
  /\ ~killed
  /\ nextLeg <= NumLegs
  /\ nextLeg /= LicenseLeg
  /\ nextLeg' = nextLeg + 1
  /\ failedLegs' = failedLegs + 1
  /\ UNCHANGED <<phase, hasDisallowed, killed, skippedLegs>>

RunOtherSignal ==
  /\ phase = "running"
  /\ ~killed
  /\ nextLeg <= NumLegs
  /\ nextLeg /= LicenseLeg
  /\ killed' = TRUE
  /\ nextLeg' = nextLeg + 1
  /\ failedLegs' = failedLegs + 1
  /\ UNCHANGED <<phase, hasDisallowed, skippedLegs>>

RunLicensePass ==
  /\ phase = "running"
  /\ ~killed
  /\ nextLeg = LicenseLeg
  /\ ~hasDisallowed
  /\ nextLeg' = nextLeg + 1
  /\ UNCHANGED <<phase, hasDisallowed, killed, failedLegs, skippedLegs>>

RunLicenseFail ==
  /\ phase = "running"
  /\ ~killed
  /\ nextLeg = LicenseLeg
  /\ hasDisallowed
  /\ nextLeg' = nextLeg + 1
  /\ failedLegs' = failedLegs + 1
  /\ UNCHANGED <<phase, hasDisallowed, killed, skippedLegs>>

RunLicenseSignal ==
  /\ phase = "running"
  /\ ~killed
  /\ nextLeg = LicenseLeg
  /\ killed' = TRUE
  /\ nextLeg' = nextLeg + 1
  /\ failedLegs' = failedLegs + 1
  /\ UNCHANGED <<phase, hasDisallowed, skippedLegs>>

SkipLegAfterSignal ==
  /\ phase = "running"
  /\ killed
  /\ nextLeg <= NumLegs
  /\ nextLeg' = nextLeg + 1
  /\ skippedLegs' = skippedLegs + 1
  /\ UNCHANGED <<phase, hasDisallowed, killed, failedLegs>>

FinishPass ==
  /\ phase = "running"
  /\ nextLeg = NumLegs + 1
  /\ failedLegs = 0
  /\ ~killed
  /\ phase' = "pass"
  /\ UNCHANGED <<hasDisallowed, killed, nextLeg, failedLegs, skippedLegs>>

FinishFail ==
  /\ phase = "running"
  /\ nextLeg = NumLegs + 1
  /\ failedLegs > 0
  /\ phase' = "fail"
  /\ UNCHANGED <<hasDisallowed, killed, nextLeg, failedLegs, skippedLegs>>

StutterDone ==
  /\ phase \in {"pass", "fail"}
  /\ UNCHANGED vars

Next ==
  \/ RunOtherPass
  \/ RunOtherExitFail
  \/ RunOtherSignal
  \/ RunLicensePass
  \/ RunLicenseFail
  \/ RunLicenseSignal
  \/ SkipLegAfterSignal
  \/ FinishPass
  \/ FinishFail
  \/ StutterDone

Spec ==
  /\ Init
  /\ [][Next]_vars
  /\ WF_vars(RunOtherPass)
  /\ WF_vars(RunOtherExitFail)
  /\ WF_vars(RunOtherSignal)
  /\ WF_vars(RunLicensePass)
  /\ WF_vars(RunLicenseFail)
  /\ WF_vars(RunLicenseSignal)
  /\ WF_vars(SkipLegAfterSignal)
  /\ WF_vars(FinishPass)
  /\ WF_vars(FinishFail)

Terminates ==
  <>(phase \in {"pass", "fail"})

====
