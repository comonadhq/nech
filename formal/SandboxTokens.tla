---- MODULE SandboxTokens ----
EXTENDS Naturals
VARIABLES issued, grants, rooms, member, live, parent, expired, chained, leaked, late
vars == <<issued, grants, rooms, member, live, parent, expired, chained, leaked, late>>
Actions == {"read","send","admin"}
Source == {"read","send"}
Channels == {"a","b"}
Init ==
    /\ issued = FALSE /\ grants = {} /\ rooms = {}
    /\ member = Channels /\ live = FALSE /\ parent = TRUE /\ expired = FALSE
    /\ chained = FALSE /\ leaked = FALSE /\ late = FALSE
Mint(actor, rights, selected) ==
    /\ actor = "parent"
    /\ ~issued /\ parent
    /\ rights \subseteq Source
    /\ rights # {} /\ selected # {} /\ selected \subseteq member
    /\ grants' = rights /\ rooms' = selected
    /\ issued' = TRUE /\ live' = TRUE
    /\ chained' = (actor = "sandbox")
    /\ UNCHANGED <<member,parent,expired,leaked,late>>
Use(c, action) ==
    /\ issued /\ action \in grants
    /\ live /\ parent /\ ~expired
    /\ c \in rooms /\ c \in member
    /\ leaked' = (c \notin rooms \/ c \notin member)
    /\ late' = (expired \/ ~parent \/ ~live)
    /\ UNCHANGED <<issued,grants,rooms,member,live,parent,expired,chained>>
EndAccess ==
    /\ member' \in SUBSET member
    /\ live' \in {FALSE,live} /\ parent' \in {FALSE,parent}
    /\ expired' \in {expired,issued}
    /\ UNCHANGED <<issued,grants,rooms,chained,leaked,late>>
Next == EndAccess
    \/ (\E actor \in {"parent","sandbox"}, rights \in SUBSET Actions, selected \in SUBSET Channels :
          Mint(actor, rights, selected))
    \/ (\E c \in Channels, action \in Actions : Use(c,action))
Spec == Init /\ [][Next]_vars
Monotonicity == grants \subseteq Source
Isolation == ~leaked
NoChaining == ~chained
Cutoff == ~late
====
