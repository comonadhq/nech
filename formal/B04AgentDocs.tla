---- MODULE B04AgentDocs ----
EXTENDS Naturals, FiniteSets

CONSTANTS Presets, UnknownSlugs, Categories, Transports, Languages

VARIABLES
  requestedSlug,
  resolvedStatus,
  catalogFilter,
  filteredCount,
  renderedSelfMade,
  activeTransport,
  activeLanguage,
  copyStatus,
  patHasWorkspaceHeader,
  effectImports,
  bareHtmlControls

vars == <<
  requestedSlug,
  resolvedStatus,
  catalogFilter,
  filteredCount,
  renderedSelfMade,
  activeTransport,
  activeLanguage,
  copyStatus,
  patHasWorkspaceHeader,
  effectImports,
  bareHtmlControls
>>

AllSlugs == Presets \cup UnknownSlugs
CopyStates == {"idle", "copied", "failed"}
ClipboardModes == {"available", "blocked"}

PresetCategory(slug) ==
  IF slug = "claude" THEN "desktop_app"
  ELSE IF slug \in {"claude_code", "codex", "muse_code", "gemini_cli"} THEN "coding_cli"
  ELSE IF slug = "cursor" THEN "ide"
  ELSE IF slug \in {"muse", "chatgpt", "grok"} THEN "web_assistant"
  ELSE "custom"

MatchingCount(cat) ==
  IF cat = "all" THEN Cardinality(Presets)
  ELSE Cardinality({ s \in Presets : PresetCategory(s) = cat })

UsesPatHeader(slug, transport) ==
  (slug \in {"grok", "custom"}) \/ (transport \in {"rest", "mcp", "a2a"})

Init ==
  /\ requestedSlug = "claude"
  /\ resolvedStatus = 200
  /\ catalogFilter = "all"
  /\ filteredCount = Cardinality(Presets)
  /\ renderedSelfMade = FALSE
  /\ activeTransport = "rest"
  /\ activeLanguage = "typescript"
  /\ copyStatus = "idle"
  /\ patHasWorkspaceHeader = TRUE
  /\ effectImports = 0
  /\ bareHtmlControls = 0

TypeOK ==
  /\ requestedSlug \in AllSlugs
  /\ resolvedStatus \in {200, 404}
  /\ catalogFilter \in Categories
  /\ filteredCount \in 0..Cardinality(Presets)
  /\ renderedSelfMade \in BOOLEAN
  /\ activeTransport \in Transports
  /\ activeLanguage \in Languages
  /\ copyStatus \in CopyStates
  /\ patHasWorkspaceHeader \in BOOLEAN
  /\ effectImports \in 0..1
  /\ bareHtmlControls \in 0..1

ResolveRoute(slug) ==
  /\ slug \in AllSlugs
  /\ LET nextStatus == IF slug \in Presets THEN 200 ELSE 404
         nextSelfMade == (nextStatus = 200) /\ (slug = "custom")
         nextCopy == "idle"
     IN
       /\ requestedSlug' = slug
       /\ resolvedStatus' = nextStatus
       /\ renderedSelfMade' = nextSelfMade
       /\ copyStatus' = nextCopy
       /\ patHasWorkspaceHeader' = IF UsesPatHeader(slug, activeTransport) THEN TRUE ELSE patHasWorkspaceHeader
       /\ UNCHANGED <<catalogFilter, filteredCount, activeTransport, activeLanguage, effectImports, bareHtmlControls>>

FilterCatalog(cat) ==
  /\ cat \in Categories
  /\ LET count == MatchingCount(cat)
     IN
       /\ catalogFilter' = cat
       /\ filteredCount' = count
       /\ UNCHANGED <<requestedSlug, resolvedStatus, renderedSelfMade, activeTransport, activeLanguage, copyStatus, patHasWorkspaceHeader, effectImports, bareHtmlControls>>

SelectRecipeTab(nextTransport, nextLanguage) ==
  /\ renderedSelfMade = TRUE
  /\ nextTransport \in Transports
  /\ nextLanguage \in Languages
  /\ activeTransport' = nextTransport
  /\ activeLanguage' = nextLanguage
  /\ copyStatus' = "idle"
  /\ patHasWorkspaceHeader' = TRUE
  /\ UNCHANGED <<requestedSlug, resolvedStatus, catalogFilter, filteredCount, renderedSelfMade, effectImports, bareHtmlControls>>

TriggerCopy(mode) ==
  /\ resolvedStatus = 200
  /\ mode \in ClipboardModes
  /\ copyStatus' = IF mode = "available" THEN "copied" ELSE "failed"
  /\ UNCHANGED <<requestedSlug, resolvedStatus, catalogFilter, filteredCount, renderedSelfMade, activeTransport, activeLanguage, patHasWorkspaceHeader, effectImports, bareHtmlControls>>

ResetCopy ==
  /\ copyStatus # "idle"
  /\ copyStatus' = "idle"
  /\ UNCHANGED <<requestedSlug, resolvedStatus, catalogFilter, filteredCount, renderedSelfMade, activeTransport, activeLanguage, patHasWorkspaceHeader, effectImports, bareHtmlControls>>

VerifyBuildBoundary ==
  /\ effectImports' = 0
  /\ bareHtmlControls' = 0
  /\ UNCHANGED <<requestedSlug, resolvedStatus, catalogFilter, filteredCount, renderedSelfMade, activeTransport, activeLanguage, copyStatus, patHasWorkspaceHeader>>

Next ==
  \/ \E s \in AllSlugs : ResolveRoute(s)
  \/ \E c \in Categories : FilterCatalog(c)
  \/ \E t \in Transports, l \in Languages : SelectRecipeTab(t, l)
  \/ \E m \in ClipboardModes : TriggerCopy(m)
  \/ ResetCopy
  \/ VerifyBuildBoundary

Spec == Init /\ [][Next]_vars

StaticRouteAndCatalogBounds ==
  /\ (resolvedStatus = 200) <=> (requestedSlug \in Presets)
  /\ (catalogFilter = "all") => (filteredCount = Cardinality(Presets))
  /\ (catalogFilter # "all") => (filteredCount >= 1 /\ filteredCount < Cardinality(Presets))
  /\ renderedSelfMade <=> ((resolvedStatus = 200) /\ (requestedSlug = "custom"))

SelfMadeRecipeAndCopyBounds ==
  /\ (resolvedStatus = 404) => (copyStatus = "idle")
  /\ patHasWorkspaceHeader = TRUE
  /\ renderedSelfMade => (activeTransport \in Transports /\ activeLanguage \in Languages)

ImportAndUiSdkBoundary ==
  /\ effectImports = 0
  /\ bareHtmlControls = 0

Safety ==
  /\ StaticRouteAndCatalogBounds
  /\ SelfMadeRecipeAndCopyBounds
  /\ ImportAndUiSdkBoundary

====
