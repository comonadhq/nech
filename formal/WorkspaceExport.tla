---- MODULE WorkspaceExport ----
EXTENDS Naturals

CONSTANTS People

VARIABLES role, exports, answers, permits, stores, roleChanges

vars == <<role, exports, answers, permits, stores, roleChanges>>

Roles == {"owner", "admin", "member"}

States == {"none", "pending", "ready", "expired"}

Answers == [call : {"create", "list", "download"}, owner : BOOLEAN, own : BOOLEAN, permitted : BOOLEAN]

IsOwner(person) == role[person] = "owner"

Answer(name, person, maker, permission) ==
  [call |-> name, owner |-> IsOwner(person), own |-> maker = person, permitted |-> permission]

Init ==
  /\ role \in [People -> Roles]
  /\ exports \in [People -> {"none", "ready"}]
  /\ answers = {}
  /\ permits = 0
  /\ stores = 0
  /\ roleChanges = 0

CreateExport(person) ==
  /\ permits < 2
  /\ LET permission == IsOwner(person)
         new == permission /\ \A maker \in People : exports[maker] # "pending"
     IN
     /\ answers' = answers \cup {Answer("create", person, person, permission)}
     /\ exports' = IF new THEN [exports EXCEPT ![person] = "pending"] ELSE exports
     /\ permits' = IF new THEN permits + 1 ELSE permits
     /\ stores' = IF new THEN stores + 1 ELSE stores
  /\ UNCHANGED <<role, roleChanges>>

ListExports(person) ==
  /\ LET permission == IsOwner(person) IN
     answers' = answers \cup {Answer("list", person, person, permission)}
  /\ UNCHANGED <<role, exports, permits, stores, roleChanges>>

DownloadExport(person, maker) ==
  /\ exports[maker] = "ready"
  /\ LET permission == IsOwner(person) /\ maker = person IN
     answers' = answers \cup {Answer("download", person, maker, permission)}
  /\ UNCHANGED <<role, exports, permits, stores, roleChanges>>

FinishExport(maker) ==
  /\ exports[maker] = "pending"
  /\ exports' = [exports EXCEPT ![maker] = "ready"]
  /\ UNCHANGED <<role, answers, permits, stores, roleChanges>>

ExpireExport(maker) ==
  /\ exports[maker] = "ready"
  /\ exports' = [exports EXCEPT ![maker] = "expired"]
  /\ UNCHANGED <<role, answers, permits, stores, roleChanges>>

ChangeRole(person, next) ==
  /\ roleChanges < 1
  /\ next # role[person]
  /\ role' = [role EXCEPT ![person] = next]
  /\ roleChanges' = roleChanges + 1
  /\ UNCHANGED <<exports, answers, permits, stores>>

Next ==
  \/ \E person \in People : CreateExport(person)
  \/ \E person \in People : ListExports(person)
  \/ \E person \in People, maker \in People : DownloadExport(person, maker)
  \/ \E maker \in People : FinishExport(maker)
  \/ \E maker \in People : ExpireExport(maker)
  \/ \E person \in People, next \in Roles : ChangeRole(person, next)

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ role \in [People -> Roles]
  /\ exports \in [People -> States]
  /\ answers \subseteq Answers
  /\ permits \in 0..2
  /\ stores \in 0..2
  /\ roleChanges \in 0..1

OnlyAnOwnerGetsAnExport == \A answer \in answers : answer.permitted => answer.owner

OnlyTheRequesterDownloads ==
  \A answer \in answers : answer.call = "download" /\ answer.permitted => answer.own

AnOwnerIsNeverRefused ==
  \A answer \in answers :
    answer.owner /\ (answer.call # "download" \/ answer.own) => answer.permitted

ARefusalStoresNothing == stores = permits
====
