---- MODULE DeployPipeline ----

VARIABLES
  triggerKind,
  authorized,
  secretEnv,
  scannerChanged,
  forceScanner,
  skipMigrations,
  cliUnpublished,
  dbState,
  scannerState,
  apiState,
  workerDeployed,
  appDeployed,
  webDeployed,
  cliPublished,
  smokePassed

vars == <<
  triggerKind,
  authorized,
  secretEnv,
  scannerChanged,
  forceScanner,
  skipMigrations,
  cliUnpublished,
  dbState,
  scannerState,
  apiState,
  workerDeployed,
  appDeployed,
  webDeployed,
  cliPublished,
  smokePassed
>>

TriggerKinds == {
  "none",
  "main_check_ok",
  "pr_check_ok",
  "main_check_fail",
  "main_dispatch",
  "branch_dispatch"
}

SecretEnvs == {"none", "production_main", "pr_context"}
DbStates == {"pending", "migrated", "skipped", "failed"}
ScannerStates == {"pending", "deployed", "skipped", "failed"}
ApiStates == {"pending", "ready", "failed"}

TypeOK ==
  /\ triggerKind \in TriggerKinds
  /\ authorized \in BOOLEAN
  /\ secretEnv \in SecretEnvs
  /\ scannerChanged \in BOOLEAN
  /\ forceScanner \in BOOLEAN
  /\ skipMigrations \in BOOLEAN
  /\ cliUnpublished \in BOOLEAN
  /\ dbState \in DbStates
  /\ scannerState \in ScannerStates
  /\ apiState \in ApiStates
  /\ workerDeployed \in BOOLEAN
  /\ appDeployed \in BOOLEAN
  /\ webDeployed \in BOOLEAN
  /\ cliPublished \in BOOLEAN
  /\ smokePassed \in BOOLEAN

TriggerAuthorizationBounds ==
  /\ (authorized => triggerKind \in {"main_check_ok", "main_dispatch"})
  /\ (secretEnv /= "none" => (authorized /\ secretEnv = "production_main"))

RolloutOrderBounds ==
  /\ (dbState = "skipped" => (authorized /\ triggerKind = "main_dispatch" /\ skipMigrations))
  /\ (apiState = "ready" => (authorized /\ dbState \in {"migrated", "skipped"} /\ scannerState \in {"deployed", "skipped"}))
  /\ ((workerDeployed \/ appDeployed \/ webDeployed \/ cliPublished) => (authorized /\ dbState \in {"migrated", "skipped"} /\ apiState = "ready"))

ConditionalTargetBounds ==
  /\ (scannerState = "deployed" => (authorized /\ (scannerChanged \/ forceScanner)))
  /\ (cliPublished => (authorized /\ cliUnpublished))

SmokeCompletionBounds ==
  smokePassed => (authorized /\ apiState = "ready" /\ workerDeployed /\ appDeployed /\ webDeployed)

Init ==
  /\ triggerKind = "none"
  /\ authorized = FALSE
  /\ secretEnv = "none"
  /\ scannerChanged = FALSE
  /\ forceScanner = FALSE
  /\ skipMigrations = FALSE
  /\ cliUnpublished = FALSE
  /\ dbState = "pending"
  /\ scannerState = "pending"
  /\ apiState = "pending"
  /\ workerDeployed = FALSE
  /\ appDeployed = FALSE
  /\ webDeployed = FALSE
  /\ cliPublished = FALSE
  /\ smokePassed = FALSE

EvaluateTrigger(kind, scanDiff, forceScan, skipDb, cliNew) ==
  /\ kind \in TriggerKinds \ {"none"}
  /\ scanDiff \in BOOLEAN
  /\ forceScan \in BOOLEAN
  /\ skipDb \in BOOLEAN
  /\ cliNew \in BOOLEAN
  /\ LET
       isAuth == kind \in {"main_check_ok", "main_dispatch"}
       nextEnv == IF isAuth THEN "production_main" ELSE "none"
     IN
       /\ triggerKind' = kind
       /\ authorized' = isAuth
       /\ secretEnv' = nextEnv
       /\ scannerChanged' = scanDiff
       /\ forceScanner' = forceScan
       /\ skipMigrations' = skipDb
       /\ cliUnpublished' = cliNew
       /\ dbState' = "pending"
       /\ scannerState' = "pending"
       /\ apiState' = "pending"
       /\ workerDeployed' = FALSE
       /\ appDeployed' = FALSE
       /\ webDeployed' = FALSE
       /\ cliPublished' = FALSE
       /\ smokePassed' = FALSE

RunDbMigrate(ok) ==
  /\ authorized
  /\ dbState = "pending"
  /\ ok \in BOOLEAN
  /\ LET
       allowSkipDb == triggerKind = "main_dispatch" /\ skipMigrations
     IN
       /\ dbState' = IF allowSkipDb THEN "skipped" ELSE (IF ok THEN "migrated" ELSE "failed")
       /\ UNCHANGED <<
            triggerKind, authorized, secretEnv, scannerChanged, forceScanner, skipMigrations, cliUnpublished,
            scannerState, apiState, workerDeployed, appDeployed, webDeployed, cliPublished, smokePassed
          >>

RunScanner(ok) ==
  /\ authorized
  /\ scannerState = "pending"
  /\ ok \in BOOLEAN
  /\ LET
       needScanner == scannerChanged \/ forceScanner
     IN
       /\ scannerState' = IF ~needScanner THEN "skipped" ELSE (IF ok THEN "deployed" ELSE "failed")
       /\ UNCHANGED <<
            triggerKind, authorized, secretEnv, scannerChanged, forceScanner, skipMigrations, cliUnpublished,
            dbState, apiState, workerDeployed, appDeployed, webDeployed, cliPublished, smokePassed
          >>

DeployApi(ok) ==
  /\ authorized
  /\ LET
       dbDone == dbState \in {"migrated", "skipped"}
       scannerDone == scannerState \in {"deployed", "skipped"}
     IN
       /\ dbDone
       /\ scannerDone
       /\ apiState = "pending"
       /\ ok \in BOOLEAN
       /\ apiState' = IF ok THEN "ready" ELSE "failed"
       /\ UNCHANGED <<
            triggerKind, authorized, secretEnv, scannerChanged, forceScanner, skipMigrations, cliUnpublished,
            dbState, scannerState, workerDeployed, appDeployed, webDeployed, cliPublished, smokePassed
          >>

DeployDownstream ==
  /\ authorized
  /\ LET
       apiReady == dbState \in {"migrated", "skipped"} /\ apiState = "ready"
       allowCli == cliUnpublished
     IN
       /\ apiReady
       /\ ~workerDeployed
       /\ workerDeployed' = TRUE
       /\ appDeployed' = TRUE
       /\ webDeployed' = TRUE
       /\ cliPublished' = allowCli
       /\ UNCHANGED <<
            triggerKind, authorized, secretEnv, scannerChanged, forceScanner, skipMigrations, cliUnpublished,
            dbState, scannerState, apiState, smokePassed
          >>

RunSmoke ==
  /\ authorized
  /\ LET
       downstreamDone == apiState = "ready" /\ workerDeployed /\ appDeployed /\ webDeployed
     IN
       /\ downstreamDone
       /\ ~smokePassed
       /\ smokePassed' = TRUE
       /\ UNCHANGED <<
            triggerKind, authorized, secretEnv, scannerChanged, forceScanner, skipMigrations, cliUnpublished,
            dbState, scannerState, apiState, workerDeployed, appDeployed, webDeployed, cliPublished
          >>

Stutter ==
  UNCHANGED vars

Next ==
  \/ \E k \in TriggerKinds \ {"none"}, sd \in BOOLEAN, fs \in BOOLEAN, sm \in BOOLEAN, cn \in BOOLEAN :
       EvaluateTrigger(k, sd, fs, sm, cn)
  \/ \E ok \in BOOLEAN : RunDbMigrate(ok)
  \/ \E ok \in BOOLEAN : RunScanner(ok)
  \/ \E ok \in BOOLEAN : DeployApi(ok)
  \/ DeployDownstream
  \/ RunSmoke
  \/ Stutter

Spec ==
  /\ Init
  /\ [][Next]_vars

====
