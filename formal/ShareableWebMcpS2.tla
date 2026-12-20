------------------------- MODULE ShareableWebMcpS2 -------------------------
EXTENDS Naturals

VARIABLES
  secretConfigured,
  cookieSizeOk,
  invitationBurned,
  cookiePresent,
  cookieContact,
  tab1Contact,
  serverStatus,
  c2Status,
  clock,
  hardDeadline,
  hasSendScope,
  lastResponse,
  writes

vars == <<
  secretConfigured,
  cookieSizeOk,
  invitationBurned,
  cookiePresent,
  cookieContact,
  tab1Contact,
  serverStatus,
  c2Status,
  clock,
  hardDeadline,
  hasSendScope,
  lastResponse,
  writes
>>

Contacts == {"none", "c1", "c2"}
Statuses == {"none", "pending_approval", "active", "blocked", "revoked"}
C2Statuses == {"none", "active"}
Threads == {"t1", "t2"}
Responses == {"none", "pending_keep", "terminal_purge", "replaced_409"}

WriteRecord == [
  tabContact: Contacts,
  cookieContactAtWrite: Contacts,
  targetThread: Threads,
  confirmed: BOOLEAN,
  wasActive: BOOLEAN,
  hadScope: BOOLEAN
]

TypeOK ==
  /\ secretConfigured \in BOOLEAN
  /\ cookieSizeOk \in BOOLEAN
  /\ invitationBurned \in BOOLEAN
  /\ cookiePresent \in BOOLEAN
  /\ cookieContact \in Contacts
  /\ tab1Contact \in Contacts
  /\ serverStatus \in Statuses
  /\ c2Status \in C2Statuses
  /\ clock \in 0..2
  /\ hardDeadline \in 1..2
  /\ hasSendScope \in BOOLEAN
  /\ lastResponse \in Responses
  /\ writes \subseteq WriteRecord

Init ==
  /\ secretConfigured \in BOOLEAN
  /\ cookieSizeOk \in BOOLEAN
  /\ invitationBurned = FALSE
  /\ cookiePresent = FALSE
  /\ cookieContact = "none"
  /\ tab1Contact = "none"
  /\ serverStatus = "none"
  /\ c2Status = "none"
  /\ clock = 0
  /\ hardDeadline \in 1..2
  /\ hasSendScope \in BOOLEAN
  /\ lastResponse = "none"
  /\ writes = {}

RedeemWebView ==
  /\ ~invitationBurned
  /\ secretConfigured
  /\ cookieSizeOk
  /\ clock < hardDeadline
  /\ invitationBurned' = TRUE
  /\ cookiePresent' = TRUE
  /\ cookieContact' = "c1"
  /\ tab1Contact' = "c1"
  /\ serverStatus' \in {"pending_approval", "active"}
  /\ lastResponse' = "none"
  /\ UNCHANGED <<
      secretConfigured, cookieSizeOk, c2Status, clock, hardDeadline,
      hasSendScope, writes
    >>

ApproveGuest ==
  /\ serverStatus = "pending_approval"
  /\ clock < hardDeadline
  /\ serverStatus' = "active"
  /\ lastResponse' = "none"
  /\ UNCHANGED <<
      secretConfigured, cookieSizeOk, invitationBurned, cookiePresent,
      cookieContact, tab1Contact, c2Status, clock, hardDeadline, hasSendScope,
      writes
    >>

RedeemSecondLink ==
  /\ cookiePresent
  /\ cookieContact = "c1"
  /\ secretConfigured
  /\ cookieSizeOk
  /\ clock < hardDeadline
  /\ cookieContact' = "c2"
  /\ c2Status' = "active"
  /\ lastResponse' = "none"
  /\ UNCHANGED <<
      secretConfigured, cookieSizeOk, invitationBurned, cookiePresent,
      tab1Contact, serverStatus, clock, hardDeadline, hasSendScope, writes
    >>

PollPendingApproval ==
  /\ cookiePresent
  /\ tab1Contact = cookieContact
  /\ serverStatus = "pending_approval"
  /\ clock < hardDeadline
  /\ lastResponse' = "pending_keep"
  /\ UNCHANGED <<
      secretConfigured, cookieSizeOk, invitationBurned, cookiePresent,
      cookieContact, tab1Contact, serverStatus, c2Status, clock, hardDeadline,
      hasSendScope, writes
    >>

RejectStaleTab ==
  /\ cookiePresent
  /\ tab1Contact # "none"
  /\ tab1Contact # cookieContact
  /\ lastResponse' = "replaced_409"
  /\ UNCHANGED <<
      secretConfigured, cookieSizeOk, invitationBurned, cookiePresent,
      cookieContact, tab1Contact, serverStatus, c2Status, clock, hardDeadline,
      hasSendScope, writes
    >>

TabCleanup(callerContact) ==
  /\ callerContact \in {"c1", "c2"}
  /\ (callerContact = "c1" => tab1Contact = "c1")
  /\ (callerContact = "c2" => c2Status = "active")
  /\ cookiePresent
  /\ IF callerContact = cookieContact
     THEN
       /\ cookiePresent' = FALSE
       /\ cookieContact' = "none"
       /\ lastResponse' = "terminal_purge"
       /\ IF callerContact = "c2"
          THEN c2Status' = "none"
          ELSE UNCHANGED c2Status
     ELSE
       /\ lastResponse' = "replaced_409"
       /\ UNCHANGED <<cookiePresent, cookieContact, c2Status>>
  /\ UNCHANGED <<
      secretConfigured, cookieSizeOk, invitationBurned, tab1Contact,
      serverStatus, clock, hardDeadline, hasSendScope, writes
    >>

HandleRevokedOrBlocked(nextStatus) ==
  /\ nextStatus \in {"revoked", "blocked"}
  /\ cookiePresent
  /\ serverStatus \in {"pending_approval", "active"}
  /\ serverStatus' = nextStatus
  /\ IF cookieContact = "c1"
     THEN
       /\ cookiePresent' = FALSE
       /\ cookieContact' = "none"
       /\ lastResponse' = "terminal_purge"
     ELSE
       /\ lastResponse' = "replaced_409"
       /\ UNCHANGED <<cookiePresent, cookieContact>>
  /\ UNCHANGED <<
      secretConfigured, cookieSizeOk, invitationBurned, tab1Contact,
      c2Status, clock, hardDeadline, hasSendScope, writes
    >>

AdvanceClock ==
  /\ clock < 2
  /\ clock' = clock + 1
  /\ IF clock + 1 >= hardDeadline /\ cookiePresent
     THEN
       /\ cookiePresent' = FALSE
       /\ cookieContact' = "none"
       /\ c2Status' = "none"
       /\ lastResponse' = "terminal_purge"
     ELSE
       /\ UNCHANGED <<cookiePresent, cookieContact, c2Status, lastResponse>>
  /\ UNCHANGED <<
      secretConfigured, cookieSizeOk, invitationBurned, tab1Contact,
      serverStatus, hardDeadline, hasSendScope, writes
    >>

WebMcpWrite(targetThread, humanConfirmed) ==
  /\ targetThread \in Threads
  /\ humanConfirmed \in BOOLEAN
  /\ cookiePresent
  /\ tab1Contact = cookieContact
  /\ serverStatus = "active"
  /\ clock < hardDeadline
  /\ targetThread = "t1"
  /\ hasSendScope
  /\ humanConfirmed
  /\ writes' = writes \cup {[
      tabContact |-> tab1Contact,
      cookieContactAtWrite |-> cookieContact,
      targetThread |-> targetThread,
      confirmed |-> humanConfirmed,
      wasActive |-> (serverStatus = "active" /\ clock < hardDeadline /\ cookiePresent),
      hadScope |-> hasSendScope
    ]}
  /\ UNCHANGED <<
      secretConfigured, cookieSizeOk, invitationBurned, cookiePresent,
      cookieContact, tab1Contact, serverStatus, c2Status, clock, hardDeadline,
      hasSendScope, lastResponse
    >>

Idle == UNCHANGED vars

Next ==
  \/ RedeemWebView
  \/ ApproveGuest
  \/ RedeemSecondLink
  \/ PollPendingApproval
  \/ RejectStaleTab
  \/ \E caller \in {"c1", "c2"} : TabCleanup(caller)
  \/ \E s \in {"revoked", "blocked"} : HandleRevokedOrBlocked(s)
  \/ AdvanceClock
  \/ \E th \in Threads, c \in BOOLEAN : WebMcpWrite(th, c)
  \/ Idle

Spec == Init /\ [][Next]_vars

PreRedeemNoBurn ==
  invitationBurned => (secretConfigured /\ cookieSizeOk)

TabBindingSafety ==
  \A w \in writes : w.tabContact = w.cookieContactAtWrite /\ w.wasActive

ThreadPinSafety ==
  \A w \in writes : w.targetThread = "t1"

WebMcpConfirmationSafety ==
  \A w \in writes : w.confirmed /\ w.hadScope

CookieLifecycleSafety ==
  /\ (c2Status = "active" => (cookiePresent /\ cookieContact = "c2"))
  /\ (lastResponse = "terminal_purge" => (~cookiePresent /\ cookieContact = "none"))
  /\ (lastResponse = "replaced_409" => (cookiePresent /\ cookieContact # tab1Contact))
  /\ ((serverStatus \in {"revoked", "blocked"} /\ c2Status = "none") => (~cookiePresent /\ cookieContact = "none"))
  /\ (lastResponse = "pending_keep" => (cookiePresent /\ clock < hardDeadline))

GuestWebViewSafety ==
  /\ PreRedeemNoBurn
  /\ TabBindingSafety
  /\ ThreadPinSafety
  /\ WebMcpConfirmationSafety
  /\ CookieLifecycleSafety

=============================================================================
