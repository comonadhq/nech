--------------------------- MODULE OAuthCimd ---------------------------
EXTENDS Naturals

UrlClasses == {"valid_cimd", "invalid_url"}
IpClasses == {"public_ip", "private_ip"}
HttpClasses == {"ok_200", "not_modified_304", "redirect_3xx", "error"}
DocClasses == {"valid_doc", "mismatch_or_bad"}
ApprovalDocClasses == {"none", "valid_doc", "mismatch_or_bad"}
CacheClasses == {"cacheable", "revalidate", "no_store"}
StoredModes == {"none", "cacheable", "revalidate", "no_store"}
CallerKinds == {"matching_cimd", "wrong_cimd", "surrogate_dcr"}
RedirectRelations == {"none", "same_host", "different_host", "native"}

VARIABLES
  connectedToHostile,
  redirectFollowed,
  unsolicited304Accepted,
  cimdRowStored,
  cimdRevoked,
  cimdMutatedWhileRevoked,
  dcrLookupHitCimd,
  storedCacheMode,
  cacheFresh,
  storedHasValidators,
  storedDocValid,
  errorCached,
  noStoreWrittenOnValidate,
  lastApprovalDocClass,
  authorizeValid,
  authorizeMode,
  cookieHasClientMeta,
  consentShowsCimdHost,
  consentRedirectRelation,
  consentMismatchWarned,
  codeIssued,
  tokenActive,
  tokenFlowRemoteFetch,
  crossClientTokenAccepted

vars == <<
  connectedToHostile,
  redirectFollowed,
  unsolicited304Accepted,
  cimdRowStored,
  cimdRevoked,
  cimdMutatedWhileRevoked,
  dcrLookupHitCimd,
  storedCacheMode,
  cacheFresh,
  storedHasValidators,
  storedDocValid,
  errorCached,
  noStoreWrittenOnValidate,
  lastApprovalDocClass,
  authorizeValid,
  authorizeMode,
  cookieHasClientMeta,
  consentShowsCimdHost,
  consentRedirectRelation,
  consentMismatchWarned,
  codeIssued,
  tokenActive,
  tokenFlowRemoteFetch,
  crossClientTokenAccepted
>>

TypeOK ==
  /\ connectedToHostile \in BOOLEAN
  /\ redirectFollowed \in BOOLEAN
  /\ unsolicited304Accepted \in BOOLEAN
  /\ cimdRowStored \in BOOLEAN
  /\ cimdRevoked \in BOOLEAN
  /\ cimdMutatedWhileRevoked \in BOOLEAN
  /\ dcrLookupHitCimd \in BOOLEAN
  /\ storedCacheMode \in StoredModes
  /\ cacheFresh \in BOOLEAN
  /\ storedHasValidators \in BOOLEAN
  /\ storedDocValid \in BOOLEAN
  /\ errorCached \in BOOLEAN
  /\ noStoreWrittenOnValidate \in BOOLEAN
  /\ lastApprovalDocClass \in ApprovalDocClasses
  /\ authorizeValid \in BOOLEAN
  /\ authorizeMode \in StoredModes
  /\ cookieHasClientMeta \in BOOLEAN
  /\ consentShowsCimdHost \in BOOLEAN
  /\ consentRedirectRelation \in RedirectRelations
  /\ consentMismatchWarned \in BOOLEAN
  /\ codeIssued \in BOOLEAN
  /\ tokenActive \in BOOLEAN
  /\ tokenFlowRemoteFetch \in BOOLEAN
  /\ crossClientTokenAccepted \in BOOLEAN

Init ==
  /\ connectedToHostile = FALSE
  /\ redirectFollowed = FALSE
  /\ unsolicited304Accepted = FALSE
  /\ cimdRowStored = FALSE
  /\ cimdRevoked = FALSE
  /\ cimdMutatedWhileRevoked = FALSE
  /\ dcrLookupHitCimd = FALSE
  /\ storedCacheMode = "none"
  /\ cacheFresh = FALSE
  /\ storedHasValidators = FALSE
  /\ storedDocValid = TRUE
  /\ errorCached = FALSE
  /\ noStoreWrittenOnValidate = FALSE
  /\ lastApprovalDocClass = "none"
  /\ authorizeValid = FALSE
  /\ authorizeMode = "none"
  /\ cookieHasClientMeta = FALSE
  /\ consentShowsCimdHost = FALSE
  /\ consentRedirectRelation = "none"
  /\ consentMismatchWarned = FALSE
  /\ codeIssued = FALSE
  /\ tokenActive = FALSE
  /\ tokenFlowRemoteFetch = FALSE
  /\ crossClientTokenAccepted = FALSE

ParseAndValidateUrl(urlClass) ==
  /\ urlClass \in UrlClasses
  /\ IF urlClass = "invalid_url"
       THEN /\ connectedToHostile' = connectedToHostile
            /\ authorizeValid' = FALSE
       ELSE /\ connectedToHostile' = connectedToHostile
            /\ authorizeValid' = authorizeValid
  /\ UNCHANGED <<
       redirectFollowed, unsolicited304Accepted, cimdRowStored, cimdRevoked,
       cimdMutatedWhileRevoked, dcrLookupHitCimd, storedCacheMode, cacheFresh,
       storedHasValidators, storedDocValid, errorCached,
       noStoreWrittenOnValidate, lastApprovalDocClass, authorizeMode, cookieHasClientMeta,
       consentShowsCimdHost, consentRedirectRelation, consentMismatchWarned,
       codeIssued, tokenActive, tokenFlowRemoteFetch, crossClientTokenAccepted
     >>

FetchCimdDocument(urlClass, ipClass, httpClass) ==
  /\ urlClass \in UrlClasses
  /\ ipClass \in IpClasses
  /\ httpClass \in HttpClasses
  /\ LET canSendValidator ==
           cimdRowStored /\ ~cimdRevoked /\ storedCacheMode \in {"cacheable", "revalidate"} /\ ~cacheFresh /\ storedHasValidators
     IN
     IF urlClass = "invalid_url" \/ ipClass = "private_ip"
       THEN /\ connectedToHostile' = FALSE
            /\ redirectFollowed' = redirectFollowed
            /\ unsolicited304Accepted' = unsolicited304Accepted
       ELSE IF httpClass = "redirect_3xx"
         THEN /\ connectedToHostile' = connectedToHostile
              /\ redirectFollowed' = FALSE
              /\ unsolicited304Accepted' = unsolicited304Accepted
         ELSE IF httpClass = "not_modified_304" /\ ~canSendValidator
           THEN /\ connectedToHostile' = connectedToHostile
                /\ redirectFollowed' = redirectFollowed
                /\ unsolicited304Accepted' = FALSE
           ELSE /\ connectedToHostile' = connectedToHostile
                /\ redirectFollowed' = redirectFollowed
                /\ unsolicited304Accepted' = unsolicited304Accepted
  /\ UNCHANGED <<
       cimdRowStored, cimdRevoked, cimdMutatedWhileRevoked, dcrLookupHitCimd,
       storedCacheMode, cacheFresh, storedHasValidators, storedDocValid,
       errorCached, noStoreWrittenOnValidate, lastApprovalDocClass,
       authorizeValid, authorizeMode,
       cookieHasClientMeta, consentShowsCimdHost, consentRedirectRelation,
       consentMismatchWarned, codeIssued, tokenActive, tokenFlowRemoteFetch,
       crossClientTokenAccepted
     >>

ValidateAuthorizeCimd(docClass, cacheClass) ==
  /\ docClass \in DocClasses
  /\ cacheClass \in CacheClasses
  /\ cookieHasClientMeta' = FALSE
  /\ IF cimdRevoked
       THEN /\ authorizeValid' = FALSE
            /\ authorizeMode' = "none"
            /\ UNCHANGED <<
                 cimdRowStored, storedCacheMode, cacheFresh, storedHasValidators,
                 storedDocValid, errorCached, noStoreWrittenOnValidate,
                 cimdMutatedWhileRevoked
               >>
       ELSE IF cimdRowStored /\ storedCacheMode = "cacheable" /\ cacheFresh
         THEN /\ authorizeValid' = TRUE
              /\ authorizeMode' = "cacheable"
              /\ UNCHANGED <<
                   cimdRowStored, storedCacheMode, cacheFresh, storedHasValidators,
                   storedDocValid, errorCached, noStoreWrittenOnValidate,
                   cimdMutatedWhileRevoked
                 >>
         ELSE IF docClass = "mismatch_or_bad"
           THEN /\ authorizeValid' = FALSE
                /\ authorizeMode' = "none"
                /\ errorCached' = FALSE
                /\ UNCHANGED <<
                     cimdRowStored, storedCacheMode, cacheFresh, storedHasValidators,
                     storedDocValid, noStoreWrittenOnValidate,
                     cimdMutatedWhileRevoked
                   >>
           ELSE IF cacheClass = "no_store"
             THEN /\ authorizeValid' = TRUE
                  /\ authorizeMode' = "no_store"
                  /\ noStoreWrittenOnValidate' = FALSE
                  /\ UNCHANGED <<
                       cimdRowStored, storedCacheMode, cacheFresh,
                       storedHasValidators, storedDocValid, errorCached,
                       cimdMutatedWhileRevoked
                     >>
             ELSE /\ cimdRowStored' = TRUE
                  /\ storedCacheMode' = cacheClass
                  /\ cacheFresh' = (cacheClass = "cacheable")
                  /\ storedHasValidators' = TRUE
                  /\ storedDocValid' = TRUE
                  /\ errorCached' = FALSE
                  /\ noStoreWrittenOnValidate' = noStoreWrittenOnValidate
                  /\ authorizeValid' = TRUE
                  /\ authorizeMode' = cacheClass
                  /\ cimdMutatedWhileRevoked' = cimdMutatedWhileRevoked
  /\ UNCHANGED <<
       connectedToHostile, redirectFollowed, unsolicited304Accepted,
       cimdRevoked, dcrLookupHitCimd, lastApprovalDocClass,
       consentShowsCimdHost,
       consentRedirectRelation, consentMismatchWarned, codeIssued,
       tokenActive, tokenFlowRemoteFetch, crossClientTokenAccepted
     >>

TouchCimdCache304(cacheClass) ==
  /\ cacheClass \in CacheClasses
  /\ cimdRowStored
  /\ storedCacheMode \in {"cacheable", "revalidate"}
  /\ ~cacheFresh
  /\ storedHasValidators
  /\ IF cimdRevoked
       THEN /\ cimdMutatedWhileRevoked' = FALSE
            /\ UNCHANGED <<storedCacheMode, cacheFresh, storedHasValidators, authorizeValid, authorizeMode>>
       ELSE IF cacheClass = "no_store"
         THEN /\ cimdMutatedWhileRevoked' = cimdMutatedWhileRevoked
              /\ authorizeValid' = TRUE
              /\ authorizeMode' = "no_store"
              /\ UNCHANGED <<storedCacheMode, cacheFresh, storedHasValidators>>
         ELSE /\ cimdMutatedWhileRevoked' = cimdMutatedWhileRevoked
              /\ storedCacheMode' = cacheClass
              /\ cacheFresh' = (cacheClass = "cacheable")
              /\ storedHasValidators' = TRUE
              /\ authorizeValid' = TRUE
              /\ authorizeMode' = cacheClass
  /\ UNCHANGED <<
       connectedToHostile, redirectFollowed, unsolicited304Accepted,
       cimdRowStored, cimdRevoked, dcrLookupHitCimd, storedDocValid,
       errorCached, noStoreWrittenOnValidate, lastApprovalDocClass,
       cookieHasClientMeta,
       consentShowsCimdHost, consentRedirectRelation, consentMismatchWarned,
       codeIssued, tokenActive, tokenFlowRemoteFetch, crossClientTokenAccepted
     >>

LookupDcrClient ==
  /\ dcrLookupHitCimd' = FALSE
  /\ UNCHANGED <<
       connectedToHostile, redirectFollowed, unsolicited304Accepted,
       cimdRowStored, cimdRevoked, cimdMutatedWhileRevoked, storedCacheMode,
       cacheFresh, storedHasValidators, storedDocValid, errorCached,
       noStoreWrittenOnValidate, lastApprovalDocClass, authorizeValid, authorizeMode,
       cookieHasClientMeta, consentShowsCimdHost, consentRedirectRelation,
       consentMismatchWarned, codeIssued, tokenActive, tokenFlowRemoteFetch,
       crossClientTokenAccepted
     >>

RenderCimdConsent(rel) ==
  /\ rel \in {"same_host", "different_host", "native"}
  /\ authorizeValid
  /\ ~cimdRevoked
  /\ consentShowsCimdHost' = TRUE
  /\ consentRedirectRelation' = rel
  /\ consentMismatchWarned' = (rel = "different_host")
  /\ UNCHANGED <<
       connectedToHostile, redirectFollowed, unsolicited304Accepted,
       cimdRowStored, cimdRevoked, cimdMutatedWhileRevoked, dcrLookupHitCimd,
       storedCacheMode, cacheFresh, storedHasValidators, storedDocValid,
       errorCached, noStoreWrittenOnValidate, lastApprovalDocClass,
       authorizeValid, authorizeMode,
       cookieHasClientMeta, codeIssued, tokenActive, tokenFlowRemoteFetch,
       crossClientTokenAccepted
     >>

ApproveCimdGrant(docClass, cacheClass, authzAllowed) ==
  /\ docClass \in DocClasses
  /\ cacheClass \in CacheClasses
  /\ authzAllowed \in BOOLEAN
  /\ authorizeValid
  /\ ~cimdRevoked
  /\ IF cimdRowStored /\ storedCacheMode = "cacheable" /\ cacheFresh
       THEN /\ IF authzAllowed
                 THEN /\ codeIssued' = TRUE
                      /\ lastApprovalDocClass' = "valid_doc"
                 ELSE /\ codeIssued' = codeIssued
                      /\ lastApprovalDocClass' = lastApprovalDocClass
            /\ UNCHANGED <<
                 cimdRowStored, storedCacheMode, cacheFresh,
                 storedHasValidators, storedDocValid, errorCached
               >>
       ELSE IF docClass = "mismatch_or_bad"
         THEN /\ codeIssued' = codeIssued
              /\ lastApprovalDocClass' = lastApprovalDocClass
              /\ errorCached' = FALSE
              /\ UNCHANGED <<
                   cimdRowStored, storedCacheMode, cacheFresh,
                   storedHasValidators, storedDocValid
                 >>
         ELSE IF ~authzAllowed
           THEN /\ cimdRowStored' = cimdRowStored
                /\ storedCacheMode' = storedCacheMode
                /\ UNCHANGED <<
                     cacheFresh, storedHasValidators, storedDocValid,
                     errorCached, codeIssued, lastApprovalDocClass
                   >>
           ELSE /\ cimdRowStored' = TRUE
                /\ storedCacheMode' = cacheClass
                /\ cacheFresh' = (cacheClass = "cacheable")
                /\ storedHasValidators' = (cacheClass \in {"cacheable", "revalidate"})
                /\ storedDocValid' = TRUE
                /\ codeIssued' = TRUE
                /\ lastApprovalDocClass' = docClass
                /\ UNCHANGED <<errorCached>>
  /\ UNCHANGED <<
       connectedToHostile, redirectFollowed, unsolicited304Accepted,
       cimdRevoked, cimdMutatedWhileRevoked, dcrLookupHitCimd,
       noStoreWrittenOnValidate, authorizeValid, authorizeMode,
       cookieHasClientMeta, consentShowsCimdHost, consentRedirectRelation,
       consentMismatchWarned, tokenActive, tokenFlowRemoteFetch,
       crossClientTokenAccepted
     >>

ExchangeAndRefreshOffline(callerKind) ==
  /\ callerKind \in CallerKinds
  /\ codeIssued
  /\ cimdRowStored
  /\ ~cimdRevoked
  /\ tokenFlowRemoteFetch' = FALSE
  /\ IF callerKind = "matching_cimd"
       THEN /\ tokenActive' = TRUE
            /\ crossClientTokenAccepted' = crossClientTokenAccepted
       ELSE /\ tokenActive' = tokenActive
            /\ crossClientTokenAccepted' = FALSE
  /\ UNCHANGED <<
       connectedToHostile, redirectFollowed, unsolicited304Accepted,
       cimdRowStored, cimdRevoked, cimdMutatedWhileRevoked, dcrLookupHitCimd,
       storedCacheMode, cacheFresh, storedHasValidators, storedDocValid,
       errorCached, noStoreWrittenOnValidate, lastApprovalDocClass,
       authorizeValid, authorizeMode,
       cookieHasClientMeta, consentShowsCimdHost, consentRedirectRelation,
       consentMismatchWarned, codeIssued
     >>

RevokeTokenOffline(callerKind) ==
  /\ callerKind \in CallerKinds
  /\ tokenActive
  /\ tokenFlowRemoteFetch' = FALSE
  /\ IF callerKind = "matching_cimd"
       THEN tokenActive' = FALSE
       ELSE tokenActive' = tokenActive
  /\ UNCHANGED <<
       connectedToHostile, redirectFollowed, unsolicited304Accepted,
       cimdRowStored, cimdRevoked, cimdMutatedWhileRevoked, dcrLookupHitCimd,
       storedCacheMode, cacheFresh, storedHasValidators, storedDocValid,
       errorCached, noStoreWrittenOnValidate, lastApprovalDocClass,
       authorizeValid, authorizeMode,
       cookieHasClientMeta, consentShowsCimdHost, consentRedirectRelation,
       consentMismatchWarned, codeIssued, crossClientTokenAccepted
     >>

RevokeCimdClient ==
  /\ cimdRowStored
  /\ ~cimdRevoked
  /\ cimdRevoked' = TRUE
  /\ authorizeValid' = FALSE
  /\ authorizeMode' = "none"
  /\ tokenActive' = FALSE
  /\ UNCHANGED <<
       connectedToHostile, redirectFollowed, unsolicited304Accepted,
       cimdRowStored, cimdMutatedWhileRevoked, dcrLookupHitCimd,
       storedCacheMode, cacheFresh, storedHasValidators, storedDocValid,
       errorCached, noStoreWrittenOnValidate, lastApprovalDocClass,
       cookieHasClientMeta,
       consentShowsCimdHost, consentRedirectRelation, consentMismatchWarned,
       codeIssued, tokenFlowRemoteFetch, crossClientTokenAccepted
     >>

AdvanceClock ==
  /\ cacheFresh
  /\ cacheFresh' = FALSE
  /\ UNCHANGED <<
       connectedToHostile, redirectFollowed, unsolicited304Accepted,
       cimdRowStored, cimdRevoked, cimdMutatedWhileRevoked, dcrLookupHitCimd,
       storedCacheMode, storedHasValidators, storedDocValid, errorCached,
       noStoreWrittenOnValidate, lastApprovalDocClass, authorizeValid, authorizeMode,
       cookieHasClientMeta, consentShowsCimdHost, consentRedirectRelation,
       consentMismatchWarned, codeIssued, tokenActive, tokenFlowRemoteFetch,
       crossClientTokenAccepted
     >>

Next ==
  \/ \E u \in UrlClasses : ParseAndValidateUrl(u)
  \/ \E u \in UrlClasses, ip \in IpClasses, h \in HttpClasses : FetchCimdDocument(u, ip, h)
  \/ \E d \in DocClasses, c \in CacheClasses : ValidateAuthorizeCimd(d, c)
  \/ \E c \in CacheClasses : TouchCimdCache304(c)
  \/ LookupDcrClient
  \/ \E r \in {"same_host", "different_host", "native"} : RenderCimdConsent(r)
  \/ \E d \in DocClasses, c \in CacheClasses, ok \in BOOLEAN : ApproveCimdGrant(d, c, ok)
  \/ \E k \in CallerKinds : ExchangeAndRefreshOffline(k)
  \/ \E k \in CallerKinds : RevokeTokenOffline(k)
  \/ RevokeCimdClient
  \/ AdvanceClock

Spec == Init /\ [][Next]_vars

SsrfAndUrlSafe ==
  /\ ~connectedToHostile
  /\ ~redirectFollowed
  /\ ~unsolicited304Accepted

DcrCimdDisjointAndRevocationSafe ==
  /\ ~dcrLookupHitCimd
  /\ ~cimdMutatedWhileRevoked
  /\ (cimdRevoked => (~authorizeValid /\ ~tokenActive))

CacheAndDocumentSafe ==
  /\ (cimdRowStored => storedDocValid)
  /\ ~errorCached
  /\ ~noStoreWrittenOnValidate
  /\ (codeIssued => lastApprovalDocClass = "valid_doc")
  /\ ((cimdRowStored /\ storedCacheMode = "no_store") => codeIssued)
  /\ (storedCacheMode = "no_store" => (~storedHasValidators /\ ~cacheFresh))
  /\ ~cookieHasClientMeta
  /\ (consentRedirectRelation # "none" => consentShowsCimdHost)
  /\ (consentRedirectRelation = "different_host" => consentMismatchWarned)

TokenLifecycleOfflineSafe ==
  /\ ~tokenFlowRemoteFetch
  /\ ~crossClientTokenAccepted
  /\ (tokenActive => (codeIssued /\ cimdRowStored /\ ~cimdRevoked))

OAuthCimdSafety ==
  /\ SsrfAndUrlSafe
  /\ DcrCimdDisjointAndRevocationSafe
  /\ CacheAndDocumentSafe
  /\ TokenLifecycleOfflineSafe

=============================================================================
