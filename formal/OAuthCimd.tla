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
GrantIds == {1, 2}
OptionalGrantIds == {0, 1, 2}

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
  pendingGrant,
  issuedGrants,
  noStoreAnchorGrant,
  cookieHasClientMeta,
  consentShowsCimdHost,
  consentRedirectRelation,
  consentMismatchWarned,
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
  pendingGrant,
  issuedGrants,
  noStoreAnchorGrant,
  cookieHasClientMeta,
  consentShowsCimdHost,
  consentRedirectRelation,
  consentMismatchWarned,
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
  /\ pendingGrant \in OptionalGrantIds
  /\ issuedGrants \subseteq GrantIds
  /\ noStoreAnchorGrant \in OptionalGrantIds
  /\ cookieHasClientMeta \in BOOLEAN
  /\ consentShowsCimdHost \in BOOLEAN
  /\ consentRedirectRelation \in RedirectRelations
  /\ consentMismatchWarned \in BOOLEAN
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
  /\ pendingGrant = 0
  /\ issuedGrants = {}
  /\ noStoreAnchorGrant = 0
  /\ cookieHasClientMeta = FALSE
  /\ consentShowsCimdHost = FALSE
  /\ consentRedirectRelation = "none"
  /\ consentMismatchWarned = FALSE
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
       noStoreWrittenOnValidate, lastApprovalDocClass, authorizeMode,
       pendingGrant, issuedGrants, noStoreAnchorGrant, cookieHasClientMeta,
       consentShowsCimdHost, consentRedirectRelation, consentMismatchWarned,
       tokenActive, tokenFlowRemoteFetch, crossClientTokenAccepted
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
       authorizeValid, authorizeMode, pendingGrant, issuedGrants,
       noStoreAnchorGrant, cookieHasClientMeta, consentShowsCimdHost,
       consentRedirectRelation, consentMismatchWarned, tokenActive,
       tokenFlowRemoteFetch, crossClientTokenAccepted
     >>

ValidateAuthorizeCimd(grant, docClass, cacheClass) ==
  /\ grant \in GrantIds
  /\ docClass \in DocClasses
  /\ cacheClass \in CacheClasses
  /\ cookieHasClientMeta' = FALSE
  /\ IF cimdRevoked
       THEN /\ authorizeValid' = FALSE
            /\ authorizeMode' = "none"
            /\ pendingGrant' = 0
            /\ UNCHANGED <<
                 cimdRowStored, storedCacheMode, cacheFresh, storedHasValidators,
                 storedDocValid, errorCached, noStoreWrittenOnValidate,
                 cimdMutatedWhileRevoked, noStoreAnchorGrant
               >>
       ELSE IF cimdRowStored /\ storedCacheMode = "cacheable" /\ cacheFresh
         THEN /\ authorizeValid' = TRUE
              /\ authorizeMode' = "cacheable"
              /\ pendingGrant' = grant
              /\ UNCHANGED <<
                   cimdRowStored, storedCacheMode, cacheFresh, storedHasValidators,
                   storedDocValid, errorCached, noStoreWrittenOnValidate,
                   cimdMutatedWhileRevoked, noStoreAnchorGrant
                 >>
         ELSE IF docClass = "mismatch_or_bad"
           THEN /\ authorizeValid' = FALSE
                /\ authorizeMode' = "none"
                /\ pendingGrant' = 0
                /\ errorCached' = FALSE
                /\ UNCHANGED <<
                     cimdRowStored, storedCacheMode, cacheFresh, storedHasValidators,
                     storedDocValid, noStoreWrittenOnValidate,
                     cimdMutatedWhileRevoked, noStoreAnchorGrant
                   >>
           ELSE IF cacheClass = "no_store"
             THEN /\ authorizeValid' = TRUE
                  /\ authorizeMode' = "no_store"
                  /\ pendingGrant' = grant
                  /\ noStoreWrittenOnValidate' = FALSE
                  /\ IF cimdRowStored /\ storedCacheMode # "no_store"
                       THEN /\ storedCacheMode' = "no_store"
                            /\ cacheFresh' = FALSE
                            /\ storedHasValidators' = FALSE
                       ELSE UNCHANGED <<storedCacheMode, cacheFresh, storedHasValidators>>
                  /\ UNCHANGED <<
                       cimdRowStored, storedDocValid, errorCached,
                       cimdMutatedWhileRevoked, noStoreAnchorGrant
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
                  /\ pendingGrant' = grant
                  /\ cimdMutatedWhileRevoked' = cimdMutatedWhileRevoked
                  /\ noStoreAnchorGrant' = 0
  /\ UNCHANGED <<
       connectedToHostile, redirectFollowed, unsolicited304Accepted,
       cimdRevoked, dcrLookupHitCimd, lastApprovalDocClass, issuedGrants,
       consentShowsCimdHost, consentRedirectRelation, consentMismatchWarned,
       tokenActive, tokenFlowRemoteFetch, crossClientTokenAccepted
     >>

TouchCimdCache304(grant, cacheClass) ==
  /\ grant \in GrantIds
  /\ cacheClass \in CacheClasses
  /\ cimdRowStored
  /\ storedCacheMode \in {"cacheable", "revalidate"}
  /\ ~cacheFresh
  /\ storedHasValidators
  /\ IF cimdRevoked
       THEN /\ cimdMutatedWhileRevoked' = FALSE
            /\ UNCHANGED <<storedCacheMode, cacheFresh, storedHasValidators, authorizeValid, authorizeMode, pendingGrant, noStoreAnchorGrant>>
       ELSE /\ cimdMutatedWhileRevoked' = cimdMutatedWhileRevoked
            /\ storedCacheMode' = cacheClass
            /\ cacheFresh' = (cacheClass = "cacheable")
            /\ storedHasValidators' = (cacheClass # "no_store")
            /\ authorizeValid' = TRUE
            /\ authorizeMode' = cacheClass
            /\ pendingGrant' = grant
            /\ noStoreAnchorGrant' = 0
  /\ UNCHANGED <<
       connectedToHostile, redirectFollowed, unsolicited304Accepted,
       cimdRowStored, cimdRevoked, dcrLookupHitCimd, storedDocValid,
       errorCached, noStoreWrittenOnValidate, lastApprovalDocClass,
       issuedGrants, cookieHasClientMeta, consentShowsCimdHost,
       consentRedirectRelation, consentMismatchWarned, tokenActive,
       tokenFlowRemoteFetch, crossClientTokenAccepted
     >>

LookupDcrClient ==
  /\ dcrLookupHitCimd' = FALSE
  /\ UNCHANGED <<
       connectedToHostile, redirectFollowed, unsolicited304Accepted,
       cimdRowStored, cimdRevoked, cimdMutatedWhileRevoked, storedCacheMode,
       cacheFresh, storedHasValidators, storedDocValid, errorCached,
       noStoreWrittenOnValidate, lastApprovalDocClass, authorizeValid,
       authorizeMode, pendingGrant, issuedGrants, noStoreAnchorGrant,
       cookieHasClientMeta, consentShowsCimdHost, consentRedirectRelation,
       consentMismatchWarned, tokenActive, tokenFlowRemoteFetch,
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
       authorizeValid, authorizeMode, pendingGrant, issuedGrants,
       noStoreAnchorGrant, cookieHasClientMeta, tokenActive,
       tokenFlowRemoteFetch, crossClientTokenAccepted
     >>

ApproveCimdGrant(docClass, cacheClass, authzAllowed) ==
  /\ docClass \in DocClasses
  /\ cacheClass \in CacheClasses
  /\ authzAllowed \in BOOLEAN
  /\ authorizeValid
  /\ pendingGrant \in GrantIds
  /\ ~cimdRevoked
  /\ IF cimdRowStored /\ storedCacheMode = "cacheable" /\ cacheFresh
       THEN /\ IF authzAllowed
                 THEN /\ issuedGrants' = issuedGrants \cup {pendingGrant}
                      /\ lastApprovalDocClass' = "valid_doc"
                 ELSE /\ issuedGrants' = issuedGrants
                      /\ lastApprovalDocClass' = lastApprovalDocClass
            /\ UNCHANGED <<
                 cimdRowStored, storedCacheMode, cacheFresh,
                 storedHasValidators, storedDocValid, errorCached,
                 noStoreAnchorGrant
               >>
       ELSE IF docClass = "mismatch_or_bad"
         THEN /\ issuedGrants' = issuedGrants
              /\ lastApprovalDocClass' = lastApprovalDocClass
              /\ errorCached' = FALSE
              /\ UNCHANGED <<
                   cimdRowStored, storedCacheMode, cacheFresh,
                   storedHasValidators, storedDocValid, noStoreAnchorGrant
                 >>
         ELSE IF ~authzAllowed
           THEN /\ cimdRowStored' = cimdRowStored
                /\ storedCacheMode' = storedCacheMode
                /\ cacheFresh' = cacheFresh
                /\ storedHasValidators' = storedHasValidators
                /\ noStoreAnchorGrant' = noStoreAnchorGrant
                /\ UNCHANGED <<
                     storedDocValid, errorCached, issuedGrants,
                     lastApprovalDocClass
                   >>
           ELSE /\ cimdRowStored' = TRUE
                /\ storedCacheMode' = cacheClass
                /\ cacheFresh' = (cacheClass = "cacheable")
                /\ storedHasValidators' = (cacheClass \in {"cacheable", "revalidate"})
                /\ storedDocValid' = TRUE
                /\ issuedGrants' = issuedGrants \cup {pendingGrant}
                /\ lastApprovalDocClass' = docClass
                /\ noStoreAnchorGrant' = IF cacheClass = "no_store" THEN pendingGrant ELSE 0
                /\ UNCHANGED <<errorCached>>
  /\ UNCHANGED <<
       connectedToHostile, redirectFollowed, unsolicited304Accepted,
       cimdRevoked, cimdMutatedWhileRevoked, dcrLookupHitCimd,
       noStoreWrittenOnValidate, authorizeValid, authorizeMode, pendingGrant,
       cookieHasClientMeta, consentShowsCimdHost, consentRedirectRelation,
       consentMismatchWarned, tokenActive, tokenFlowRemoteFetch,
       crossClientTokenAccepted
     >>

ExchangeAndRefreshOffline(callerKind) ==
  /\ callerKind \in CallerKinds
  /\ issuedGrants # {}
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
       authorizeValid, authorizeMode, pendingGrant, issuedGrants,
       noStoreAnchorGrant, cookieHasClientMeta, consentShowsCimdHost,
       consentRedirectRelation, consentMismatchWarned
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
       authorizeValid, authorizeMode, pendingGrant, issuedGrants,
       noStoreAnchorGrant, cookieHasClientMeta, consentShowsCimdHost,
       consentRedirectRelation, consentMismatchWarned,
       crossClientTokenAccepted
     >>

RevokeCimdClient ==
  /\ cimdRowStored
  /\ ~cimdRevoked
  /\ cimdRevoked' = TRUE
  /\ authorizeValid' = FALSE
  /\ authorizeMode' = "none"
  /\ pendingGrant' = 0
  /\ tokenActive' = FALSE
  /\ UNCHANGED <<
       connectedToHostile, redirectFollowed, unsolicited304Accepted,
       cimdRowStored, cimdMutatedWhileRevoked, dcrLookupHitCimd,
       storedCacheMode, cacheFresh, storedHasValidators, storedDocValid,
       errorCached, noStoreWrittenOnValidate, lastApprovalDocClass,
       issuedGrants, noStoreAnchorGrant, cookieHasClientMeta,
       consentShowsCimdHost, consentRedirectRelation, consentMismatchWarned,
       tokenFlowRemoteFetch, crossClientTokenAccepted
     >>

AdvanceClock ==
  /\ cacheFresh
  /\ cacheFresh' = FALSE
  /\ UNCHANGED <<
       connectedToHostile, redirectFollowed, unsolicited304Accepted,
       cimdRowStored, cimdRevoked, cimdMutatedWhileRevoked, dcrLookupHitCimd,
       storedCacheMode, storedHasValidators, storedDocValid, errorCached,
       noStoreWrittenOnValidate, lastApprovalDocClass, authorizeValid,
       authorizeMode, pendingGrant, issuedGrants, noStoreAnchorGrant,
       cookieHasClientMeta, consentShowsCimdHost, consentRedirectRelation,
       consentMismatchWarned, tokenActive, tokenFlowRemoteFetch,
       crossClientTokenAccepted
     >>

Next ==
  \/ \E u \in UrlClasses : ParseAndValidateUrl(u)
  \/ \E u \in UrlClasses, ip \in IpClasses, h \in HttpClasses : FetchCimdDocument(u, ip, h)
  \/ \E g \in GrantIds, d \in DocClasses, c \in CacheClasses : ValidateAuthorizeCimd(g, d, c)
  \/ \E g \in GrantIds, c \in CacheClasses : TouchCimdCache304(g, c)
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
  /\ ((issuedGrants # {}) => lastApprovalDocClass = "valid_doc")
  /\ (noStoreAnchorGrant # 0 => (cimdRowStored /\ storedCacheMode = "no_store" /\ noStoreAnchorGrant \in issuedGrants))
  /\ (storedCacheMode = "no_store" => (~storedHasValidators /\ ~cacheFresh))
  /\ ~cookieHasClientMeta
  /\ (consentRedirectRelation # "none" => consentShowsCimdHost)
  /\ (consentRedirectRelation = "different_host" => consentMismatchWarned)

TokenLifecycleOfflineSafe ==
  /\ ~tokenFlowRemoteFetch
  /\ ~crossClientTokenAccepted
  /\ (tokenActive => ((issuedGrants # {}) /\ cimdRowStored /\ ~cimdRevoked))

OAuthCimdSafety ==
  /\ SsrfAndUrlSafe
  /\ DcrCimdDisjointAndRevocationSafe
  /\ CacheAndDocumentSafe
  /\ TokenLifecycleOfflineSafe

=============================================================================
