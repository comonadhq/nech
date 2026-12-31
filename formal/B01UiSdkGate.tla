---- MODULE B01UiSdkGate ----
EXTENDS Naturals

VARIABLES phase, kind, manifestChecked, sourceChecked, tokensChecked, cssChecked, violations

vars == <<phase, kind, manifestChecked, sourceChecked, tokensChecked, cssChecked, violations>>

Phases == {"scanning", "pass", "fail"}

Kinds == {
  "clean",
  "parse_error",
  "bare_control",
  "file_input",
  "raw_status_role",
  "clickable_static",
  "direct_import",
  "undefined_token",
  "rounded_stripe",
  "shaded_stripe",
  "bad_css",
  "token_drift",
  "unpinned_manifest"
}

SourceViolationKinds == {
  "bare_control",
  "file_input",
  "raw_status_role",
  "clickable_static",
  "direct_import"
}

TypeOK ==
  /\ phase \in Phases
  /\ kind \in Kinds
  /\ manifestChecked \in BOOLEAN
  /\ sourceChecked \in BOOLEAN
  /\ tokensChecked \in BOOLEAN
  /\ cssChecked \in BOOLEAN
  /\ violations \in 0..4

NoViolationPasses ==
  (phase = "pass") => (kind = "clean")

FailClosedOnParseError ==
  (kind = "parse_error" /\ sourceChecked) => (violations > 0)

AllChecksRunBeforePass ==
  (phase = "pass") => (manifestChecked /\ sourceChecked /\ tokensChecked /\ cssChecked)

Init ==
  /\ phase = "scanning"
  /\ kind \in Kinds
  /\ manifestChecked = FALSE
  /\ sourceChecked = FALSE
  /\ tokensChecked = FALSE
  /\ cssChecked = FALSE
  /\ violations = 0

CheckManifests ==
  /\ phase = "scanning"
  /\ ~manifestChecked
  /\ manifestChecked' = TRUE
  /\ violations' = IF kind = "unpinned_manifest" THEN violations + 1 ELSE violations
  /\ UNCHANGED <<phase, kind, sourceChecked, tokensChecked, cssChecked>>

ScanSource ==
  /\ phase = "scanning"
  /\ ~sourceChecked
  /\ sourceChecked' = TRUE
  /\ violations' = IF kind = "parse_error" \/ kind \in SourceViolationKinds THEN violations + 1 ELSE violations
  /\ UNCHANGED <<phase, kind, manifestChecked, tokensChecked, cssChecked>>

ValidateTokens ==
  /\ phase = "scanning"
  /\ ~tokensChecked
  /\ tokensChecked' = TRUE
  /\ violations' = IF kind \in {"undefined_token", "token_drift", "rounded_stripe", "shaded_stripe"} THEN violations + 1 ELSE violations
  /\ UNCHANGED <<phase, kind, manifestChecked, sourceChecked, cssChecked>>

ScanCss ==
  /\ phase = "scanning"
  /\ ~cssChecked
  /\ cssChecked' = TRUE
  /\ violations' = IF kind = "bad_css" THEN violations + 1 ELSE violations
  /\ UNCHANGED <<phase, kind, manifestChecked, sourceChecked, tokensChecked>>

FinishGate ==
  /\ phase = "scanning"
  /\ manifestChecked /\ sourceChecked /\ tokensChecked /\ cssChecked
  /\ phase' = IF violations = 0 THEN "pass" ELSE "fail"
  /\ UNCHANGED <<kind, manifestChecked, sourceChecked, tokensChecked, cssChecked, violations>>

StutterDone ==
  /\ phase \in {"pass", "fail"}
  /\ UNCHANGED vars

Next ==
  \/ CheckManifests
  \/ ScanSource
  \/ ValidateTokens
  \/ ScanCss
  \/ FinishGate
  \/ StutterDone

Spec ==
  /\ Init
  /\ [][Next]_vars

====
