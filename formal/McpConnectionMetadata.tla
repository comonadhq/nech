----------------------- MODULE McpConnectionMetadata -----------------------
EXTENDS Naturals

ProtocolVersions == {"2025-03-26", "2025-11-25", "fallback"}
InlineIconKinds == {"none", "png_valid", "png_oversized", "svg"}
HttpsIconKinds == {"none", "https_valid"}
SizeBudgets == {"under_16k", "over_16k"}
DocUriKinds == {"none", "https_live", "http_bad"}
ClientMetaKinds == {"none", "valid_https", "hostile_uri"}
ConsentPhases == {"idle", "invalid", "signed_out", "ready"}

VARIABLES
  serverInitialized,
  negotiatedVersion,
  inlineIconKind,
  httpsIconKind,
  serverInfoChars,
  policyPageLive,
  termsPageLive,
  prmDocUri,
  prmPolicyPublished,
  prmTermsPublished,
  asDocUri,
  asPolicyPublished,
  asTermsPublished,
  oidcAliasMatchesAs,
  storedClientMeta,
  clientRevoked,
  authorizeSummaryMeta,
  cookieHasClientMeta,
  consentPhase,
  nechBrandingShown,
  userClickedLogoPreview,
  thirdPartyLogoLoaded,
  referrerLeak,
  renderedClientMeta

vars == <<
  serverInitialized,
  negotiatedVersion,
  inlineIconKind,
  httpsIconKind,
  serverInfoChars,
  policyPageLive,
  termsPageLive,
  prmDocUri,
  prmPolicyPublished,
  prmTermsPublished,
  asDocUri,
  asPolicyPublished,
  asTermsPublished,
  oidcAliasMatchesAs,
  storedClientMeta,
  clientRevoked,
  authorizeSummaryMeta,
  cookieHasClientMeta,
  consentPhase,
  nechBrandingShown,
  userClickedLogoPreview,
  thirdPartyLogoLoaded,
  referrerLeak,
  renderedClientMeta
>>

TypeOK ==
  /\ serverInitialized \in BOOLEAN
  /\ negotiatedVersion \in ProtocolVersions
  /\ inlineIconKind \in InlineIconKinds
  /\ httpsIconKind \in HttpsIconKinds
  /\ serverInfoChars \in SizeBudgets
  /\ policyPageLive \in BOOLEAN
  /\ termsPageLive \in BOOLEAN
  /\ prmDocUri \in DocUriKinds
  /\ prmPolicyPublished \in BOOLEAN
  /\ prmTermsPublished \in BOOLEAN
  /\ asDocUri \in DocUriKinds
  /\ asPolicyPublished \in BOOLEAN
  /\ asTermsPublished \in BOOLEAN
  /\ oidcAliasMatchesAs \in BOOLEAN
  /\ storedClientMeta \in ClientMetaKinds
  /\ clientRevoked \in BOOLEAN
  /\ authorizeSummaryMeta \in ClientMetaKinds
  /\ cookieHasClientMeta \in BOOLEAN
  /\ consentPhase \in ConsentPhases
  /\ nechBrandingShown \in BOOLEAN
  /\ userClickedLogoPreview \in BOOLEAN
  /\ thirdPartyLogoLoaded \in BOOLEAN
  /\ referrerLeak \in BOOLEAN
  /\ renderedClientMeta \in ClientMetaKinds

Init ==
  /\ serverInitialized = FALSE
  /\ negotiatedVersion = "2025-11-25"
  /\ inlineIconKind = "none"
  /\ httpsIconKind = "none"
  /\ serverInfoChars = "under_16k"
  /\ policyPageLive = FALSE
  /\ termsPageLive = FALSE
  /\ prmDocUri = "https_live"
  /\ prmPolicyPublished = FALSE
  /\ prmTermsPublished = FALSE
  /\ asDocUri = "https_live"
  /\ asPolicyPublished = FALSE
  /\ asTermsPublished = FALSE
  /\ oidcAliasMatchesAs = TRUE
  /\ storedClientMeta = "none"
  /\ clientRevoked = FALSE
  /\ authorizeSummaryMeta = "none"
  /\ cookieHasClientMeta = FALSE
  /\ consentPhase = "idle"
  /\ nechBrandingShown = FALSE
  /\ userClickedLogoPreview = FALSE
  /\ thirdPartyLogoLoaded = FALSE
  /\ referrerLeak = FALSE
  /\ renderedClientMeta = "none"

InitializeServer(v) ==
  /\ v \in ProtocolVersions
  /\ serverInitialized' = TRUE
  /\ negotiatedVersion' = v
  /\ inlineIconKind' = "png_valid"
  /\ httpsIconKind' = "https_valid"
  /\ serverInfoChars' = "under_16k"
  /\ UNCHANGED <<
       policyPageLive, termsPageLive, prmDocUri, prmPolicyPublished,
       prmTermsPublished, asDocUri, asPolicyPublished, asTermsPublished,
       oidcAliasMatchesAs, storedClientMeta, clientRevoked,
       authorizeSummaryMeta, cookieHasClientMeta, consentPhase,
       nechBrandingShown, userClickedLogoPreview, thirdPartyLogoLoaded,
       referrerLeak, renderedClientMeta
     >>

LaunchLegalPages ==
  /\ (~policyPageLive \/ ~termsPageLive)
  /\ policyPageLive' = TRUE
  /\ termsPageLive' = TRUE
  /\ UNCHANGED <<
       serverInitialized, negotiatedVersion, inlineIconKind, httpsIconKind,
       serverInfoChars, prmDocUri, prmPolicyPublished, prmTermsPublished,
       asDocUri, asPolicyPublished, asTermsPublished, oidcAliasMatchesAs,
       storedClientMeta, clientRevoked, authorizeSummaryMeta,
       cookieHasClientMeta, consentPhase, nechBrandingShown,
       userClickedLogoPreview, thirdPartyLogoLoaded, referrerLeak,
       renderedClientMeta
     >>

PublishDiscoveryDocs ==
  /\ prmDocUri' = "https_live"
  /\ prmPolicyPublished' = policyPageLive
  /\ prmTermsPublished' = termsPageLive
  /\ asDocUri' = "https_live"
  /\ asPolicyPublished' = policyPageLive
  /\ asTermsPublished' = termsPageLive
  /\ oidcAliasMatchesAs' = TRUE
  /\ UNCHANGED <<
       serverInitialized, negotiatedVersion, inlineIconKind, httpsIconKind,
       serverInfoChars, policyPageLive, termsPageLive, storedClientMeta,
       clientRevoked, authorizeSummaryMeta, cookieHasClientMeta,
       consentPhase, nechBrandingShown, userClickedLogoPreview,
       thirdPartyLogoLoaded, referrerLeak, renderedClientMeta
     >>

RegisterClient(u) ==
  /\ u \in ClientMetaKinds
  /\ IF u = "hostile_uri"
       THEN /\ storedClientMeta' = storedClientMeta
            /\ clientRevoked' = clientRevoked
            /\ authorizeSummaryMeta' = authorizeSummaryMeta
       ELSE /\ storedClientMeta' = u
            /\ clientRevoked' = FALSE
            /\ authorizeSummaryMeta' = "none"
  /\ UNCHANGED <<
       serverInitialized, negotiatedVersion, inlineIconKind, httpsIconKind,
       serverInfoChars, policyPageLive, termsPageLive, prmDocUri,
       prmPolicyPublished, prmTermsPublished, asDocUri, asPolicyPublished,
       asTermsPublished, oidcAliasMatchesAs, cookieHasClientMeta,
       consentPhase, nechBrandingShown, userClickedLogoPreview,
       thirdPartyLogoLoaded, referrerLeak, renderedClientMeta
     >>

ValidateAuthorize ==
  /\ cookieHasClientMeta' = FALSE
  /\ IF clientRevoked \/ storedClientMeta = "hostile_uri"
       THEN authorizeSummaryMeta' = "none"
       ELSE authorizeSummaryMeta' = storedClientMeta
  /\ UNCHANGED <<
       serverInitialized, negotiatedVersion, inlineIconKind, httpsIconKind,
       serverInfoChars, policyPageLive, termsPageLive, prmDocUri,
       prmPolicyPublished, prmTermsPublished, asDocUri, asPolicyPublished,
       asTermsPublished, oidcAliasMatchesAs, storedClientMeta, clientRevoked,
       consentPhase, nechBrandingShown, userClickedLogoPreview,
       thirdPartyLogoLoaded, referrerLeak, renderedClientMeta
     >>

RevokeClient ==
  /\ ~clientRevoked
  /\ clientRevoked' = TRUE
  /\ authorizeSummaryMeta' = "none"
  /\ UNCHANGED <<
       serverInitialized, negotiatedVersion, inlineIconKind, httpsIconKind,
       serverInfoChars, policyPageLive, termsPageLive, prmDocUri,
       prmPolicyPublished, prmTermsPublished, asDocUri, asPolicyPublished,
       asTermsPublished, oidcAliasMatchesAs, storedClientMeta,
       cookieHasClientMeta, consentPhase, nechBrandingShown,
       userClickedLogoPreview, thirdPartyLogoLoaded, referrerLeak,
       renderedClientMeta
     >>

RenderConsent(phase) ==
  /\ phase \in {"invalid", "signed_out", "ready"}
  /\ consentPhase' = phase
  /\ nechBrandingShown' = TRUE
  /\ renderedClientMeta' =
       IF phase \in {"signed_out", "ready"} /\ authorizeSummaryMeta = "valid_https"
         THEN "valid_https"
         ELSE "none"
  /\ userClickedLogoPreview' = FALSE
  /\ thirdPartyLogoLoaded' = FALSE
  /\ referrerLeak' = FALSE
  /\ UNCHANGED <<
       serverInitialized, negotiatedVersion, inlineIconKind, httpsIconKind,
       serverInfoChars, policyPageLive, termsPageLive, prmDocUri,
       prmPolicyPublished, prmTermsPublished, asDocUri, asPolicyPublished,
       asTermsPublished, oidcAliasMatchesAs, storedClientMeta, clientRevoked,
       authorizeSummaryMeta, cookieHasClientMeta
     >>

ClickLogoPreview ==
  /\ consentPhase \in {"signed_out", "ready"}
  /\ renderedClientMeta = "valid_https"
  /\ ~userClickedLogoPreview
  /\ userClickedLogoPreview' = TRUE
  /\ thirdPartyLogoLoaded' = TRUE
  /\ referrerLeak' = FALSE
  /\ UNCHANGED <<
       serverInitialized, negotiatedVersion, inlineIconKind, httpsIconKind,
       serverInfoChars, policyPageLive, termsPageLive, prmDocUri,
       prmPolicyPublished, prmTermsPublished, asDocUri, asPolicyPublished,
       asTermsPublished, oidcAliasMatchesAs, storedClientMeta, clientRevoked,
       authorizeSummaryMeta, cookieHasClientMeta, consentPhase,
       nechBrandingShown, renderedClientMeta
     >>

LogoLoadError ==
  /\ thirdPartyLogoLoaded
  /\ thirdPartyLogoLoaded' = FALSE
  /\ UNCHANGED <<
       serverInitialized, negotiatedVersion, inlineIconKind, httpsIconKind,
       serverInfoChars, policyPageLive, termsPageLive, prmDocUri,
       prmPolicyPublished, prmTermsPublished, asDocUri, asPolicyPublished,
       asTermsPublished, oidcAliasMatchesAs, storedClientMeta, clientRevoked,
       authorizeSummaryMeta, cookieHasClientMeta, consentPhase,
       nechBrandingShown, userClickedLogoPreview, referrerLeak,
       renderedClientMeta
     >>

Next ==
  \/ \E v \in ProtocolVersions : InitializeServer(v)
  \/ LaunchLegalPages
  \/ PublishDiscoveryDocs
  \/ \E u \in ClientMetaKinds : RegisterClient(u)
  \/ ValidateAuthorize
  \/ RevokeClient
  \/ \E p \in {"invalid", "signed_out", "ready"} : RenderConsent(p)
  \/ ClickLogoPreview
  \/ LogoLoadError

Spec == Init /\ [][Next]_vars

ServerInfoCompliant ==
  serverInitialized =>
    /\ inlineIconKind = "png_valid"
    /\ httpsIconKind = "https_valid"
    /\ serverInfoChars = "under_16k"

DiscoveryMetadataSafe ==
  /\ prmDocUri = "https_live"
  /\ asDocUri = "https_live"
  /\ oidcAliasMatchesAs
  /\ (prmPolicyPublished => policyPageLive)
  /\ (prmTermsPublished => termsPageLive)
  /\ (asPolicyPublished => policyPageLive)
  /\ (asTermsPublished => termsPageLive)

ClientMetadataValidated ==
  /\ storedClientMeta # "hostile_uri"
  /\ authorizeSummaryMeta # "hostile_uri"
  /\ (clientRevoked => authorizeSummaryMeta = "none")
  /\ ~cookieHasClientMeta

ConsentPrivacyGuarded ==
  /\ (consentPhase # "idle" => nechBrandingShown)
  /\ (thirdPartyLogoLoaded => (userClickedLogoPreview /\ renderedClientMeta = "valid_https"))
  /\ renderedClientMeta # "hostile_uri"
  /\ ~referrerLeak

McpMetadataSafety ==
  /\ ServerInfoCompliant
  /\ DiscoveryMetadataSafe
  /\ ClientMetadataValidated
  /\ ConsentPrivacyGuarded

=============================================================================
