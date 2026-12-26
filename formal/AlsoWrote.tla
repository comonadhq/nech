---- MODULE AlsoWrote ----
EXTENDS Naturals
CONSTANTS Texts, Chats, LastTime

VARIABLES now, askedAt, place, posted, edited, isDeleted, hasYes, readChats, news

vars == <<now, askedAt, place, posted, edited, isDeleted, hasYes, readChats, news>>

Written(text) == IF edited[text] > posted[text] THEN edited[text] ELSE posted[text]

Counts(text) ==
  /\ askedAt > 0
  /\ place[text] \in readChats
  /\ ~isDeleted[text]
  /\ ~hasYes[text]
  /\ Written(text) > askedAt

Line ==
  IF \E text \in Texts : Counts(text)
  THEN CHOOSE text \in Texts : Counts(text) /\ \A other \in Texts : Counts(other) => Written(text) <= Written(other)
  ELSE "none"

Init ==
  /\ now = 1
  /\ askedAt = 0
  /\ place = [text \in Texts |-> "nowhere"]
  /\ posted = [text \in Texts |-> 0]
  /\ edited = [text \in Texts |-> 0]
  /\ isDeleted = [text \in Texts |-> FALSE]
  /\ hasYes = [text \in Texts |-> FALSE]
  /\ readChats \in SUBSET Chats
  /\ news = {}

Ask ==
  /\ askedAt = 0
  /\ now < LastTime
  /\ askedAt' = now
  /\ now' = now + 1
  /\ UNCHANGED <<place, posted, edited, isDeleted, hasYes, readChats, news>>

Write(text, chat, yes) ==
  /\ place[text] = "nowhere"
  /\ now < LastTime
  /\ now' = now + 1
  /\ place' = [place EXCEPT ![text] = chat]
  /\ posted' = [posted EXCEPT ![text] = now]
  /\ hasYes' = [hasYes EXCEPT ![text] = yes]
  /\ news' = IF askedAt > 0 /\ ~yes THEN news \cup {text} ELSE news
  /\ UNCHANGED <<askedAt, edited, isDeleted, readChats>>

Change(text) ==
  /\ place[text] # "nowhere"
  /\ ~isDeleted[text]
  /\ now < LastTime
  /\ now' = now + 1
  /\ edited' = [edited EXCEPT ![text] = now]
  /\ hasYes' = [hasYes EXCEPT ![text] = FALSE]
  /\ news' = IF askedAt > 0 THEN news \cup {text} ELSE news
  /\ UNCHANGED <<askedAt, place, posted, isDeleted, readChats>>

Delete(text) ==
  /\ place[text] # "nowhere"
  /\ ~isDeleted[text]
  /\ isDeleted' = [isDeleted EXCEPT ![text] = TRUE]
  /\ news' = news \ {text}
  /\ UNCHANGED <<now, askedAt, place, posted, edited, hasYes, readChats>>

ComeOrGo(chat) ==
  /\ now < LastTime
  /\ now' = now + 1
  /\ readChats' = IF chat \in readChats THEN readChats \ {chat} ELSE readChats \cup {chat}
  /\ UNCHANGED <<askedAt, place, posted, edited, isDeleted, hasYes, news>>

Rests == now = LastTime /\ UNCHANGED vars

Next ==
  \/ Ask \/ Rests
  \/ \E text \in Texts, chat \in Chats, yes \in BOOLEAN : Write(text, chat, yes)
  \/ \E text \in Texts : Change(text) \/ Delete(text)
  \/ \E chat \in Chats : ComeOrGo(chat)

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ now \in 1..LastTime
  /\ askedAt \in 0..LastTime
  /\ place \in [Texts -> Chats \cup {"nowhere"}]
  /\ posted \in [Texts -> 0..LastTime]
  /\ edited \in [Texts -> 0..LastTime]
  /\ isDeleted \in [Texts -> BOOLEAN]
  /\ hasYes \in [Texts -> BOOLEAN]
  /\ readChats \subseteq Chats
  /\ news \subseteq Texts

IsNewsForThem(text) == text \in news /\ place[text] \in readChats

TheLineIsTrue == Line # "none" => IsNewsForThem(Line)

NoNewsIsSilent == (\E text \in Texts : IsNewsForThem(text)) => Line # "none"

TheLineIsTheFirst == \A text \in Texts : IsNewsForThem(text) /\ Line # "none" => Written(Line) <= Written(text)
====
