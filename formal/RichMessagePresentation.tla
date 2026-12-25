---- MODULE RichMessagePresentation ----
EXTENDS Naturals

Surfaces == {"feed", "thread", "oversight", "guest", "revisions"}
ChannelSurfaces == Surfaces \ {"guest"}
MentionSurfaces == {"feed", "thread", "oversight"}
Tokens == {
  "prose", "script_url", "https_url", "workspace_url",
  "channel", "code_channel", "mention", "code_mention"
}
Outcomes == {"none", "text", "external", "workspace", "channel", "mention"}
Heights == {"short", "long"}
MentionSources == {"inline", "explicit"}

VARIABLES
  surface,
  token,
  height,
  joined,
  stored,
  mentionSource,
  phase,
  outcome,
  policyJoined,
  policyStored,
  chip,
  clipped,
  toggle,
  expanded

source == <<surface, token, height>>
rights == <<joined, stored, mentionSource>>
view == <<phase, outcome, policyJoined, policyStored, chip>>
layout == <<clipped, toggle, expanded>>
vars == <<source, rights, view, layout>>

TypeOK ==
  /\ surface \in Surfaces
  /\ token \in Tokens
  /\ height \in Heights
  /\ joined \in BOOLEAN
  /\ stored \in BOOLEAN
  /\ mentionSource \in MentionSources
  /\ phase \in {"stale", "parsed", "measured"}
  /\ outcome \in Outcomes
  /\ policyJoined \in BOOLEAN
  /\ policyStored \in BOOLEAN
  /\ chip \in BOOLEAN
  /\ clipped \in BOOLEAN
  /\ toggle \in BOOLEAN
  /\ expanded \in BOOLEAN

Init ==
  /\ surface \in Surfaces
  /\ token \in Tokens
  /\ height \in Heights
  /\ joined \in BOOLEAN
  /\ stored \in BOOLEAN
  /\ mentionSource \in MentionSources
  /\ phase = "stale"
  /\ outcome = "none"
  /\ policyJoined = FALSE
  /\ policyStored = FALSE
  /\ chip = FALSE
  /\ clipped = FALSE
  /\ toggle = FALSE
  /\ expanded = FALSE

AllowsWorkspace == surface \in ChannelSurfaces
AllowsMentions == surface \in MentionSurfaces

ParseRichText ==
  /\ phase = "stale"
  /\ phase' = "parsed"
  /\ outcome' =
       CASE token = "https_url" -> "external"
         [] token = "workspace_url" ->
              IF AllowsWorkspace THEN "workspace" ELSE "text"
         [] token = "channel" ->
              IF AllowsWorkspace /\ joined THEN "channel" ELSE "text"
         [] token = "mention" ->
              IF AllowsMentions /\ stored THEN "mention" ELSE "text"
         [] OTHER -> "text"
  /\ policyJoined' = joined
  /\ policyStored' = stored
  /\ chip' = (AllowsMentions /\ stored /\ outcome' # "mention")
  /\ UNCHANGED <<source, rights, layout>>

MeasureBody ==
  /\ phase = "parsed"
  /\ phase' = "measured"
  /\ clipped' = (surface = "feed" /\ height = "long" /\ ~expanded)
  /\ toggle' = (surface = "feed" /\ height = "long")
  /\ UNCHANGED <<source, rights, outcome, policyJoined, policyStored, chip, expanded>>

ToggleBody ==
  /\ phase = "measured"
  /\ toggle
  /\ expanded' = ~expanded
  /\ clipped' = expanded
  /\ UNCHANGED <<source, rights, view, toggle>>

ChangeMembership ==
  /\ joined' = ~joined
  /\ phase' = "stale"
  /\ UNCHANGED <<source, stored, mentionSource, outcome, policyJoined, policyStored, chip, layout>>

EditMessage(t, h, s, ms) ==
  /\ token' = t
  /\ height' = h
  /\ stored' = s
  /\ mentionSource' = ms
  /\ phase' = "stale"
  /\ UNCHANGED <<surface, joined, outcome, policyJoined, policyStored, chip, layout>>

Next ==
  \/ ParseRichText
  \/ MeasureBody
  \/ ToggleBody
  \/ ChangeMembership
  \/ \E t \in Tokens, h \in Heights, s \in BOOLEAN, ms \in MentionSources :
       EditMessage(t, h, s, ms)

Spec == Init /\ [][Next]_vars

Fresh == phase # "stale"

LinkTargetsSafe ==
  Fresh =>
    /\ (outcome = "external" => token = "https_url")
    /\ (outcome = "workspace" => token = "workspace_url")
    /\ (token \in {"script_url", "code_channel", "code_mention"} => outcome = "text")

GuestIsolated ==
  surface = "guest" => outcome \in {"none", "text", "external"}

ReferencesAuthorized ==
  Fresh =>
    /\ (outcome = "channel" => (AllowsWorkspace /\ joined /\ token = "channel"))
    /\ (outcome = "mention" => (AllowsMentions /\ stored /\ token = "mention"))
    /\ (surface = "revisions" => (outcome # "mention" /\ ~chip))
    /\ policyJoined = joined
    /\ policyStored = stored

MentionNeverLost ==
  (Fresh /\ AllowsMentions /\ stored) => (chip \/ outcome = "mention")

LongBodyReachable ==
  phase = "measured" =>
    /\ (clipped => (toggle /\ surface = "feed" /\ height = "long"))
    /\ (toggle => (surface = "feed" /\ height = "long"))
    /\ ((toggle /\ ~expanded) => clipped)
    /\ (expanded => ~clipped)

RichMessagePresentationSafety ==
  /\ LinkTargetsSafe
  /\ GuestIsolated
  /\ ReferencesAuthorized
  /\ MentionNeverLost
  /\ LongBodyReachable
====
