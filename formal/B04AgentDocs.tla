---- MODULE B04AgentDocs ----
EXTENDS Naturals, FiniteSets

CONSTANTS Presets, UnknownSlugs, Categories, Transports, Languages, DocsPaths

VARIABLES
  requestedSlug,
  resolvedStatus,
  catalogFilter,
  filteredCount,
  renderedSelfMade,
  activeTransport,
  activeLanguage,
  copyStatus,
  copyOwnerSlug,
  copyOwnerTransport,
  copyOwnerLanguage,
  patHeaderPresent,
  docsNavPath,
  docsNavActive

vars == <<
  requestedSlug,
  resolvedStatus,
  catalogFilter,
  filteredCount,
  renderedSelfMade,
  activeTransport,
  activeLanguage,
  copyStatus,
  copyOwnerSlug,
  copyOwnerTransport,
  copyOwnerLanguage,
  patHeaderPresent,
  docsNavPath,
  docsNavActive
>>

AllSlugs == Presets \cup UnknownSlugs
CopyStates == {"idle", "copied", "failed"}
ClipboardModes == {"available", "blocked"}
NavTabs == {"overview", "agents", "quickstarts", "none"}

PresetCategory(slug) ==
  IF slug = "claude" THEN "desktop_app"
  ELSE IF slug \in {"claude_code", "codex", "muse_code", "gemini_cli"} THEN "coding_cli"
  ELSE IF slug = "cursor" THEN "ide"
  ELSE IF slug \in {"muse", "chatgpt", "grok"} THEN "web_assistant"
  ELSE "custom"

MatchingCount(cat) ==
  IF cat = "all" THEN Cardinality(Presets)
  ELSE Cardinality({ s \in Presets : PresetCategory(s) = cat })

UsesPatAuth(slug, transport) ==
  (slug = "grok") \/ ((slug = "custom") /\ (transport \in {"rest", "mcp", "a2a"}))

NormalizeDocsNav(path) ==
  IF path \in {"/", "/docs"} THEN "overview"
  ELSE IF path \in {"/docs/agents", "/docs/agents/slug"} THEN "agents"
  ELSE "quickstarts"

Init ==
  /\ requestedSlug = "claude"
  /\ resolvedStatus = 200
  /\ catalogFilter = "all"
  /\ filteredCount = Cardinality(Presets)
  /\ renderedSelfMade = FALSE
  /\ activeTransport = "rest"
  /\ activeLanguage = "typescript"
  /\ copyStatus = "idle"
  /\ copyOwnerSlug = "none"
  /\ copyOwnerTransport = "none"
  /\ copyOwnerLanguage = "none"
  /\ patHeaderPresent = FALSE
  /\ docsNavPath = "/docs"
  /\ docsNavActive = "overview"

TypeOK ==
  /\ requestedSlug \in AllSlugs
  /\ resolvedStatus \in {200, 404}
  /\ catalogFilter \in Categories
  /\ filteredCount \in 0..Cardinality(Presets)
  /\ renderedSelfMade \in BOOLEAN
  /\ activeTransport \in Transports
  /\ activeLanguage \in Languages
  /\ copyStatus \in CopyStates
  /\ copyOwnerSlug \in AllSlugs \cup {"none"}
  /\ copyOwnerTransport \in Transports \cup {"none"}
  /\ copyOwnerLanguage \in Languages \cup {"none"}
  /\ patHeaderPresent \in BOOLEAN
  /\ docsNavPath \in DocsPaths
  /\ docsNavActive \in NavTabs

ResolveRoute(slug) ==
  /\ slug \in AllSlugs
  /\ LET nextStatus == IF slug \in Presets THEN 200 ELSE 404
         nextSelfMade == (nextStatus = 200) /\ (slug = "custom")
         nextCopy == "idle"
         nextPat == UsesPatAuth(slug, activeTransport)
     IN
       /\ requestedSlug' = slug
       /\ resolvedStatus' = nextStatus
       /\ renderedSelfMade' = nextSelfMade
       /\ copyStatus' = nextCopy
       /\ copyOwnerSlug' = IF nextCopy = "idle" THEN "none" ELSE copyOwnerSlug
       /\ copyOwnerTransport' = IF nextCopy = "idle" THEN "none" ELSE copyOwnerTransport
       /\ copyOwnerLanguage' = IF nextCopy = "idle" THEN "none" ELSE copyOwnerLanguage
       /\ patHeaderPresent' = nextPat
       /\ UNCHANGED <<catalogFilter, filteredCount, activeTransport, activeLanguage, docsNavPath, docsNavActive>>

FilterCatalog(cat) ==
  /\ cat \in Categories
  /\ LET count == MatchingCount(cat)
     IN
       /\ catalogFilter' = cat
       /\ filteredCount' = count
       /\ UNCHANGED <<requestedSlug, resolvedStatus, renderedSelfMade, activeTransport, activeLanguage, copyStatus, copyOwnerSlug, copyOwnerTransport, copyOwnerLanguage, patHeaderPresent, docsNavPath, docsNavActive>>

SelectRecipeTab(nextTransport, nextLanguage) ==
  /\ renderedSelfMade = TRUE
  /\ nextTransport \in Transports
  /\ nextLanguage \in Languages
  /\ LET nextTabCopy == "idle"
         nextTabPat == UsesPatAuth(requestedSlug, nextTransport)
     IN
       /\ activeTransport' = nextTransport
       /\ activeLanguage' = nextLanguage
       /\ copyStatus' = nextTabCopy
       /\ copyOwnerSlug' = IF nextTabCopy = "idle" THEN "none" ELSE copyOwnerSlug
       /\ copyOwnerTransport' = IF nextTabCopy = "idle" THEN "none" ELSE copyOwnerTransport
       /\ copyOwnerLanguage' = IF nextTabCopy = "idle" THEN "none" ELSE copyOwnerLanguage
       /\ patHeaderPresent' = nextTabPat
       /\ UNCHANGED <<requestedSlug, resolvedStatus, catalogFilter, filteredCount, renderedSelfMade, docsNavPath, docsNavActive>>

TriggerCopy(mode) ==
  /\ resolvedStatus = 200
  /\ mode \in ClipboardModes
  /\ copyStatus' = IF mode = "available" THEN "copied" ELSE "failed"
  /\ copyOwnerSlug' = requestedSlug
  /\ copyOwnerTransport' = activeTransport
  /\ copyOwnerLanguage' = activeLanguage
  /\ UNCHANGED <<requestedSlug, resolvedStatus, catalogFilter, filteredCount, renderedSelfMade, activeTransport, activeLanguage, patHeaderPresent, docsNavPath, docsNavActive>>

ResetCopy ==
  /\ copyStatus # "idle"
  /\ copyStatus' = "idle"
  /\ copyOwnerSlug' = "none"
  /\ copyOwnerTransport' = "none"
  /\ copyOwnerLanguage' = "none"
  /\ UNCHANGED <<requestedSlug, resolvedStatus, catalogFilter, filteredCount, renderedSelfMade, activeTransport, activeLanguage, patHeaderPresent, docsNavPath, docsNavActive>>

NavigateDocsNav(nextPath) ==
  /\ nextPath \in DocsPaths
  /\ LET nextActive == NormalizeDocsNav(nextPath)
     IN
       /\ docsNavPath' = nextPath
       /\ docsNavActive' = nextActive
       /\ UNCHANGED <<requestedSlug, resolvedStatus, catalogFilter, filteredCount, renderedSelfMade, activeTransport, activeLanguage, copyStatus, copyOwnerSlug, copyOwnerTransport, copyOwnerLanguage, patHeaderPresent>>

Next ==
  \/ \E s \in AllSlugs : ResolveRoute(s)
  \/ \E c \in Categories : FilterCatalog(c)
  \/ \E t \in Transports, l \in Languages : SelectRecipeTab(t, l)
  \/ \E m \in ClipboardModes : TriggerCopy(m)
  \/ ResetCopy
  \/ \E p \in DocsPaths : NavigateDocsNav(p)

Spec == Init /\ [][Next]_vars

StaticRouteAndCatalogBounds ==
  /\ (resolvedStatus = 200) <=> (requestedSlug \in Presets)
  /\ (catalogFilter = "all") => (filteredCount = Cardinality(Presets))
  /\ (catalogFilter # "all") => (filteredCount >= 1 /\ filteredCount < Cardinality(Presets))
  /\ renderedSelfMade <=> ((resolvedStatus = 200) /\ (requestedSlug = "custom"))

SelfMadeRecipeAndCopyBounds ==
  /\ (copyStatus # "idle") =>
       (resolvedStatus = 200
        /\ copyOwnerSlug = requestedSlug
        /\ copyOwnerTransport = activeTransport
        /\ copyOwnerLanguage = activeLanguage)
  /\ UsesPatAuth(requestedSlug, activeTransport) => (patHeaderPresent = TRUE)

DocsNavNormalizationBounds ==
  /\ (docsNavPath \in {"/", "/docs"}) => (docsNavActive = "overview")
  /\ (docsNavPath \in {"/docs/agents", "/docs/agents/slug"}) => (docsNavActive = "agents")
  /\ (docsNavPath = "/docs/quickstarts") => (docsNavActive = "quickstarts")

Safety ==
  /\ StaticRouteAndCatalogBounds
  /\ SelfMadeRecipeAndCopyBounds
  /\ DocsNavNormalizationBounds

====
