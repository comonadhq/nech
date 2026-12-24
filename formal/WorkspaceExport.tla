---- MODULE WorkspaceExport ----
EXTENDS Naturals

CONSTANTS People, Nobody

VARIABLES role, requester, state, answers, permits, stores, roleChanges

vars == <<role, requester, state, answers, permits, stores, roleChanges>>

Roles == {"owner", "admin", "member"}

Answers == [call : {"create", "list", "download"}, owner : BOOLEAN, own : BOOLEAN, permitted : BOOLEAN]

IsOwner(person) == role[person] = "owner"

Answer(name, person, permission) ==
  [call |-> name, owner |-> IsOwner(person), own |-> requester = person, permitted |-> permission]

Init ==
  /\ role \in [People -> Roles]
  /\ \/ requester = Nobody /\ state = "none"
     \/ requester \in People /\ state = "ready"
  /\ answers = {}
  /\ permits = 0
  /\ stores = 0
  /\ roleChanges = 0

CreateExport(person) ==
  /\ state \in {"none", "expired"}
  /\ permits < 1
  /\ LET permission == IsOwner(person) IN
     /\ answers' = answers \cup {Answer("create", person, permission)}
     /\ requester' = IF permission THEN person ELSE requester
     /\ state' = IF permission THEN "pending" ELSE state
     /\ permits' = IF permission THEN permits + 1 ELSE permits
     /\ stores' = IF permission THEN stores + 1 ELSE stores
  /\ UNCHANGED <<role, roleChanges>>

ListExports(person) ==
  /\ LET permission == IsOwner(person) IN
     answers' = answers \cup {Answer("list", person, permission)}
  /\ UNCHANGED <<role, requester, state, permits, stores, roleChanges>>

DownloadExport(person) ==
  /\ state = "ready"
  /\ LET permission == IsOwner(person) /\ requester = person IN
     answers' = answers \cup {Answer("download", person, permission)}
  /\ UNCHANGED <<role, requester, state, permits, stores, roleChanges>>

FinishExport ==
  /\ state = "pending"
  /\ state' = "ready"
  /\ UNCHANGED <<role, requester, answers, permits, stores, roleChanges>>

ExpireExport ==
  /\ state = "ready"
  /\ state' = "expired"
  /\ UNCHANGED <<role, requester, answers, permits, stores, roleChanges>>

ChangeRole(person, next) ==
  /\ roleChanges < 1
  /\ next # role[person]
  /\ role' = [role EXCEPT ![person] = next]
  /\ roleChanges' = roleChanges + 1
  /\ UNCHANGED <<requester, state, answers, permits, stores>>

Next ==
  \/ \E person \in People : CreateExport(person)
  \/ \E person \in People : ListExports(person)
  \/ \E person \in People : DownloadExport(person)
  \/ FinishExport
  \/ ExpireExport
  \/ \E person \in People, next \in Roles : ChangeRole(person, next)

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ role \in [People -> Roles]
  /\ requester \in People \cup {Nobody}
  /\ state \in {"none", "pending", "ready", "expired"}
  /\ answers \subseteq Answers
  /\ permits \in 0..1
  /\ stores \in 0..1
  /\ roleChanges \in 0..1

OnlyAnOwnerGetsAnExport == \A answer \in answers : answer.permitted => answer.owner

OnlyTheRequesterDownloads ==
  \A answer \in answers : answer.call = "download" /\ answer.permitted => answer.own

AnOwnerIsNeverRefused ==
  \A answer \in answers :
    answer.owner /\ (answer.call # "download" \/ answer.own) => answer.permitted

ARefusalStoresNothing == stores = permits
====
