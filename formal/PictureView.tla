---- MODULE PictureView ----
EXTENDS Naturals

Places == 4
OwnLimit == 2

VARIABLES access, file, canDecode, knowsTag, copy, step, permitted, answer, hostileWork, ownWork

reader == <<access, file, canDecode>>
work == <<hostileWork, ownWork>>
vars == <<reader, knowsTag, copy, step, permitted, answer, work>>

HasAccess == access = "member" /\ file = "open"
HasAFreePlace == hostileWork + ownWork < Places

Init ==
  /\ access = "member"
  /\ file = "open"
  /\ canDecode \in BOOLEAN
  /\ knowsTag = FALSE
  /\ copy = "none"
  /\ step = "asked"
  /\ permitted = FALSE
  /\ answer = "none"
  /\ hostileWork = 0
  /\ ownWork = 0

LoseAccess ==
  /\ access = "member"
  /\ access' = "left"
  /\ UNCHANGED <<file, canDecode, knowsTag, copy, step, permitted, answer, work>>

RevokeFile ==
  /\ file = "open"
  /\ file' = "revoked"
  /\ UNCHANGED <<access, canDecode, knowsTag, copy, step, permitted, answer, work>>

AskForAccess ==
  /\ step = "asked"
  /\ permitted' = HasAccess
  /\ step' = IF HasAccess THEN "permitted" ELSE "answered"
  /\ answer' = IF HasAccess THEN "none" ELSE "refused"
  /\ UNCHANGED <<reader, knowsTag, copy, work>>

CompareTag ==
  /\ step = "permitted"
  /\ step' = IF knowsTag \/ copy # "none" THEN "answered" ELSE "waiting"
  /\ answer' = IF knowsTag THEN "unchanged" ELSE IF copy = "made" THEN "picture" ELSE IF copy = "impossible" THEN "no picture" ELSE "none"
  /\ knowsTag' = (knowsTag \/ copy = "made")
  /\ UNCHANGED <<reader, copy, permitted, work>>

StartWork ==
  /\ step = "waiting"
  /\ HasAFreePlace
  /\ step' = "in work"
  /\ ownWork' = ownWork + 1
  /\ UNCHANGED <<reader, knowsTag, copy, permitted, answer, hostileWork>>

EndWork ==
  /\ step = "in work"
  /\ step' = "answered"
  /\ ownWork' = ownWork - 1
  /\ copy' = IF canDecode THEN "made" ELSE "impossible"
  /\ answer' = IF canDecode THEN "picture" ELSE "no picture"
  /\ knowsTag' = canDecode
  /\ UNCHANGED <<reader, permitted, hostileWork>>

HostileStart ==
  /\ HasAFreePlace
  /\ hostileWork < OwnLimit
  /\ hostileWork' = hostileWork + 1
  /\ UNCHANGED <<reader, knowsTag, copy, step, permitted, answer, ownWork>>

HostileEnd ==
  /\ hostileWork > 0
  /\ hostileWork' = hostileWork - 1
  /\ UNCHANGED <<reader, knowsTag, copy, step, permitted, answer, ownWork>>

NextView ==
  /\ step = "answered"
  /\ step' = "asked"
  /\ permitted' = FALSE
  /\ answer' = "none"
  /\ UNCHANGED <<reader, knowsTag, copy, work>>

Next ==
  \/ LoseAccess
  \/ RevokeFile
  \/ AskForAccess
  \/ CompareTag
  \/ StartWork
  \/ EndWork
  \/ HostileStart
  \/ HostileEnd
  \/ NextView

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ access \in {"member", "left"}
  /\ file \in {"open", "revoked"}
  /\ copy \in {"none", "made", "impossible"}
  /\ step \in {"asked", "permitted", "waiting", "in work", "answered"}
  /\ answer \in {"none", "refused", "unchanged", "picture", "no picture"}
  /\ hostileWork + ownWork <= Places

EachPictureHasAnAccess == answer \in {"unchanged", "picture"} => permitted

AHostileWorkspaceLeavesAPlace == step = "waiting" => HasAFreePlace

AFileThatNobodyCanReadShowsNoPicture == ~canDecode => copy # "made" /\ answer # "picture"

OneTryForADamagedFile == copy = "impossible" => step # "in work"
====
