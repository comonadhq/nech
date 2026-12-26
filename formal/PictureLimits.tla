---- MODULE PictureLimits ----
EXTENDS Naturals

Inputs == {"the built-in picture", "a photo", "a hostile file"}

VARIABLES kernel, descriptors, child, isLimited, input, isReached, answer, api, isReady

vars == <<kernel, descriptors, child, isLimited, input, isReached, answer, api, isReady>>

Init ==
  /\ kernel \in {"permits the list", "refuses the list"}
  /\ descriptors \in {"free", "none"}
  /\ child = "none"
  /\ isLimited = FALSE
  /\ input = "the built-in picture"
  /\ isReached = FALSE
  /\ answer = "none"
  /\ api = "up"
  /\ isReady = FALSE

Ask ==
  /\ api = "up"
  /\ child = "none"
  /\ input' \in Inputs
  /\ child' = "is asked"
  /\ isLimited' = FALSE
  /\ UNCHANGED <<kernel, descriptors, isReached, answer, api, isReady>>

Start ==
  /\ child = "is asked"
  /\ descriptors = "free"
  /\ child' = "starts"
  /\ UNCHANGED <<kernel, descriptors, isLimited, input, isReached, answer, api, isReady>>

FailToStart ==
  /\ child = "is asked"
  /\ descriptors = "none"
  /\ child' = "ended"
  /\ answer' = "a reason"
  /\ api' = "up"
  /\ UNCHANGED <<kernel, descriptors, isLimited, input, isReached, isReady>>

SetLimits ==
  /\ child = "starts"
  /\ kernel = "permits the list"
  /\ isLimited' = TRUE
  /\ child' = "waits for bytes"
  /\ UNCHANGED <<kernel, descriptors, input, isReached, answer, api, isReady>>

RefuseLimits ==
  /\ child = "starts"
  /\ kernel = "refuses the list"
  /\ child' = "ended"
  /\ answer' = "a reason"
  /\ UNCHANGED <<kernel, descriptors, isLimited, input, isReached, api, isReady>>

Read ==
  /\ child = "waits for bytes"
  /\ child' = "decodes"
  /\ UNCHANGED <<kernel, descriptors, isLimited, input, isReached, answer, api, isReady>>

Reach ==
  /\ child = "decodes"
  /\ input = "a hostile file"
  /\ isReached' = (isReached \/ ~isLimited)
  /\ UNCHANGED <<kernel, descriptors, child, isLimited, input, answer, api, isReady>>

Draw ==
  /\ child = "decodes"
  /\ child' = "ended"
  /\ answer' = "a picture"
  /\ UNCHANGED <<kernel, descriptors, isLimited, input, isReached, api, isReady>>

Stop ==
  /\ child \in {"starts", "waits for bytes", "decodes"}
  /\ child' = "ended"
  /\ answer' = "a reason"
  /\ UNCHANGED <<kernel, descriptors, isLimited, input, isReached, api, isReady>>

Tell ==
  /\ child = "ended"
  /\ isReady' = (isReady \/ answer = "a picture")
  /\ child' = "none"
  /\ answer' = "none"
  /\ UNCHANGED <<kernel, descriptors, isLimited, input, isReached, api>>

ChangeDescriptors ==
  /\ descriptors' = IF descriptors = "free" THEN "none" ELSE "free"
  /\ UNCHANGED <<kernel, child, isLimited, input, isReached, answer, api, isReady>>

Next ==
  \/ Ask
  \/ Start
  \/ FailToStart
  \/ SetLimits
  \/ RefuseLimits
  \/ Read
  \/ Reach
  \/ Draw
  \/ Stop
  \/ Tell
  \/ ChangeDescriptors

Spec ==
  /\ Init
  /\ [][Next]_vars
  /\ WF_vars(Start \/ FailToStart)
  /\ WF_vars(SetLimits \/ RefuseLimits)
  /\ WF_vars(Read)
  /\ WF_vars(Draw)
  /\ WF_vars(Tell)

TypeOK ==
  /\ kernel \in {"permits the list", "refuses the list"}
  /\ descriptors \in {"free", "none"}
  /\ child \in {"none", "is asked", "starts", "waits for bytes", "decodes", "ended"}
  /\ isLimited \in BOOLEAN
  /\ input \in Inputs
  /\ isReached \in BOOLEAN
  /\ answer \in {"none", "a reason", "a picture"}
  /\ api \in {"up", "down"}
  /\ isReady \in BOOLEAN

NothingIsReached == ~isReached

NoPictureWithoutLimits == answer = "a picture" => isLimited

TheApiStaysAlive == api = "up"

ReadyMeansThatItDraws == isReady => kernel = "permits the list"

EachRequestEnds == (child = "is asked") ~> (child = "none")
====
