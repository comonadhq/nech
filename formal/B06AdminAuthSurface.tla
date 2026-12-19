---- MODULE B06AdminAuthSurface ----

VARIABLES
  mintLockHeld,
  mintActionAllowed,
  secretMode,
  secretReturned,
  copyOnceEnqueued,
  adapterInputCleared,
  adapterSubmitted,
  oauthRole,
  oauthHasWorkspace,
  oauthHasScopes,
  oauthApproved,
  oauthEffectiveKind,
  oauthConflict409,
  oauthCookieKept,
  govMode,
  govNavAllowed,
  govSaveAllowed,
  approvalOutcome,
  approvalKeyRetained,
  billingUrlAllowed,
  billingNavigated,
  writeOutcome,
  writeKeyRetained,
  authRedirectHasRawToken,
  authRedirectIssued

vars == <<
  mintLockHeld,
  mintActionAllowed,
  secretMode,
  secretReturned,
  copyOnceEnqueued,
  adapterInputCleared,
  adapterSubmitted,
  oauthRole,
  oauthHasWorkspace,
  oauthHasScopes,
  oauthApproved,
  oauthEffectiveKind,
  oauthConflict409,
  oauthCookieKept,
  govMode,
  govNavAllowed,
  govSaveAllowed,
  approvalOutcome,
  approvalKeyRetained,
  billingUrlAllowed,
  billingNavigated,
  writeOutcome,
  writeKeyRetained,
  authRedirectHasRawToken,
  authRedirectIssued
>>

SecretModes == {"generate", "import"}
OAuthRoles == {"admin", "member"}
OAuthKinds == {"agent", "service"}
GovModes == {"viewing", "editing", "conflict"}
ApprovalOutcomes == {"ambiguous", "settled"}
WriteOutcomes == {"ambiguous", "succeeded"}

TypeOK ==
  /\ mintLockHeld \in BOOLEAN
  /\ mintActionAllowed \in BOOLEAN
  /\ secretMode \in SecretModes
  /\ secretReturned \in BOOLEAN
  /\ copyOnceEnqueued \in BOOLEAN
  /\ adapterInputCleared \in BOOLEAN
  /\ adapterSubmitted \in BOOLEAN
  /\ oauthRole \in OAuthRoles
  /\ oauthHasWorkspace \in BOOLEAN
  /\ oauthHasScopes \in BOOLEAN
  /\ oauthApproved \in BOOLEAN
  /\ oauthEffectiveKind \in OAuthKinds
  /\ oauthConflict409 \in BOOLEAN
  /\ oauthCookieKept \in BOOLEAN
  /\ govMode \in GovModes
  /\ govNavAllowed \in BOOLEAN
  /\ govSaveAllowed \in BOOLEAN
  /\ approvalOutcome \in ApprovalOutcomes
  /\ approvalKeyRetained \in BOOLEAN
  /\ billingUrlAllowed \in BOOLEAN
  /\ billingNavigated \in BOOLEAN
  /\ writeOutcome \in WriteOutcomes
  /\ writeKeyRetained \in BOOLEAN
  /\ authRedirectHasRawToken \in BOOLEAN
  /\ authRedirectIssued \in BOOLEAN

SecretMintAndCopyOnceBounds ==
  /\ (mintActionAllowed => ~mintLockHeld)
  /\ (copyOnceEnqueued => (secretMode = "generate" /\ secretReturned))
  /\ (adapterSubmitted => adapterInputCleared)

OAuthAndMemberRbacBounds ==
  /\ (oauthApproved => (oauthHasWorkspace /\ oauthHasScopes))
  /\ ((oauthApproved /\ oauthRole = "member") => oauthEffectiveKind = "agent")
  /\ (oauthConflict409 => oauthCookieKept)

GovernanceAndApprovalConcurrencyBounds ==
  /\ (govNavAllowed => govMode = "viewing")
  /\ (govSaveAllowed => govMode = "editing")
  /\ (approvalOutcome = "ambiguous" => approvalKeyRetained)

BillingAuthRedirectAndIdempotencyBounds ==
  /\ (billingNavigated => billingUrlAllowed)
  /\ (writeOutcome = "ambiguous" => writeKeyRetained)
  /\ (authRedirectIssued => ~authRedirectHasRawToken)

Init ==
  /\ mintLockHeld = FALSE
  /\ mintActionAllowed = TRUE
  /\ secretMode = "generate"
  /\ secretReturned = TRUE
  /\ copyOnceEnqueued = TRUE
  /\ adapterInputCleared = TRUE
  /\ adapterSubmitted = TRUE
  /\ oauthRole = "admin"
  /\ oauthHasWorkspace = TRUE
  /\ oauthHasScopes = TRUE
  /\ oauthApproved = TRUE
  /\ oauthEffectiveKind = "agent"
  /\ oauthConflict409 = FALSE
  /\ oauthCookieKept = FALSE
  /\ govMode = "viewing"
  /\ govNavAllowed = TRUE
  /\ govSaveAllowed = FALSE
  /\ approvalOutcome = "settled"
  /\ approvalKeyRetained = FALSE
  /\ billingUrlAllowed = TRUE
  /\ billingNavigated = TRUE
  /\ writeOutcome = "succeeded"
  /\ writeKeyRetained = FALSE
  /\ authRedirectHasRawToken = FALSE
  /\ authRedirectIssued = TRUE

EvaluateSecretMint(lockHeld, mode, returned, cleared) ==
  /\ lockHeld \in BOOLEAN
  /\ mode \in SecretModes
  /\ returned \in BOOLEAN
  /\ cleared \in BOOLEAN
  /\ LET
       allowMint == ~lockHeld
       enqueueCopy == mode = "generate" /\ returned
       allowAdapterSubmit == cleared
     IN
       /\ mintLockHeld' = lockHeld
       /\ mintActionAllowed' = allowMint
       /\ secretMode' = mode
       /\ secretReturned' = returned
       /\ copyOnceEnqueued' = enqueueCopy
       /\ adapterInputCleared' = cleared
       /\ adapterSubmitted' = allowAdapterSubmit
       /\ UNCHANGED <<
            oauthRole, oauthHasWorkspace, oauthHasScopes, oauthApproved,
            oauthEffectiveKind, oauthConflict409, oauthCookieKept,
            govMode, govNavAllowed, govSaveAllowed,
            approvalOutcome, approvalKeyRetained,
            billingUrlAllowed, billingNavigated,
            writeOutcome, writeKeyRetained,
            authRedirectHasRawToken, authRedirectIssued
          >>

EvaluateOAuthDecision(role, hasWs, hasScopes, reqKind, conflict409) ==
  /\ role \in OAuthRoles
  /\ hasWs \in BOOLEAN
  /\ hasScopes \in BOOLEAN
  /\ reqKind \in OAuthKinds
  /\ conflict409 \in BOOLEAN
  /\ LET
       allowApprove == hasWs /\ hasScopes
       effectiveKind == IF role = "member" THEN "agent" ELSE reqKind
       keepCookie == conflict409
     IN
       /\ oauthRole' = role
       /\ oauthHasWorkspace' = hasWs
       /\ oauthHasScopes' = hasScopes
       /\ oauthApproved' = allowApprove
       /\ oauthEffectiveKind' = effectiveKind
       /\ oauthConflict409' = conflict409
       /\ oauthCookieKept' = keepCookie
       /\ UNCHANGED <<
            mintLockHeld, mintActionAllowed, secretMode, secretReturned,
            copyOnceEnqueued, adapterInputCleared, adapterSubmitted,
            govMode, govNavAllowed, govSaveAllowed,
            approvalOutcome, approvalKeyRetained,
            billingUrlAllowed, billingNavigated,
            writeOutcome, writeKeyRetained,
            authRedirectHasRawToken, authRedirectIssued
          >>

EvaluateGovernanceAndApproval(mode, outcome) ==
  /\ mode \in GovModes
  /\ outcome \in ApprovalOutcomes
  /\ LET
       allowNav == mode = "viewing"
       allowSave == mode = "editing"
       retainApprovalKey == outcome = "ambiguous"
     IN
       /\ govMode' = mode
       /\ govNavAllowed' = allowNav
       /\ govSaveAllowed' = allowSave
       /\ approvalOutcome' = outcome
       /\ approvalKeyRetained' = retainApprovalKey
       /\ UNCHANGED <<
            mintLockHeld, mintActionAllowed, secretMode, secretReturned,
            copyOnceEnqueued, adapterInputCleared, adapterSubmitted,
            oauthRole, oauthHasWorkspace, oauthHasScopes, oauthApproved,
            oauthEffectiveKind, oauthConflict409, oauthCookieKept,
            billingUrlAllowed, billingNavigated,
            writeOutcome, writeKeyRetained,
            authRedirectHasRawToken, authRedirectIssued
          >>

EvaluateBillingAndAuthRedirect(urlAllowed, outcome, hasRawToken) ==
  /\ urlAllowed \in BOOLEAN
  /\ outcome \in WriteOutcomes
  /\ hasRawToken \in BOOLEAN
  /\ LET
       allowBillingNav == urlAllowed
       retainWriteKey == outcome = "ambiguous"
       allowAuthRedirect == ~hasRawToken
     IN
       /\ billingUrlAllowed' = urlAllowed
       /\ billingNavigated' = allowBillingNav
       /\ writeOutcome' = outcome
       /\ writeKeyRetained' = retainWriteKey
       /\ authRedirectHasRawToken' = hasRawToken
       /\ authRedirectIssued' = allowAuthRedirect
       /\ UNCHANGED <<
            mintLockHeld, mintActionAllowed, secretMode, secretReturned,
            copyOnceEnqueued, adapterInputCleared, adapterSubmitted,
            oauthRole, oauthHasWorkspace, oauthHasScopes, oauthApproved,
            oauthEffectiveKind, oauthConflict409, oauthCookieKept,
            govMode, govNavAllowed, govSaveAllowed,
            approvalOutcome, approvalKeyRetained
          >>

Stutter ==
  UNCHANGED vars

Next ==
  \/ \E l \in BOOLEAN, m \in SecretModes, r \in BOOLEAN, c \in BOOLEAN :
       EvaluateSecretMint(l, m, r, c)
  \/ \E rl \in OAuthRoles, w \in BOOLEAN, sc \in BOOLEAN, k \in OAuthKinds, cf \in BOOLEAN :
       EvaluateOAuthDecision(rl, w, sc, k, cf)
  \/ \E gm \in GovModes, ao \in ApprovalOutcomes :
       EvaluateGovernanceAndApproval(gm, ao)
  \/ \E u \in BOOLEAN, wo \in WriteOutcomes, tok \in BOOLEAN :
       EvaluateBillingAndAuthRedirect(u, wo, tok)
  \/ Stutter

Spec ==
  /\ Init
  /\ [][Next]_vars

====
