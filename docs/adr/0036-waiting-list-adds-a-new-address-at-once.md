# 0036. The waiting list adds a new address at once

Status: Accepted
Date: 2026-12-23
Supersedes: none
Amends: 0034

## Context

`ADR 0034 D3` stores a Contact only after a press on Confirm in an email. The owner tried the live list on its first day and wants people to join with their email address only.
Without the email, nobody proves that the address is real or that its owner filled in the form. Another person, a typing error or a bot can add an address.
The Resend account also sends the mail of other products, so many bounces can harm more than this list.

## Decisions

### D1. Add a new address with one form post and no email

`POST /v1/waitlist` reads the Contact, then writes the Contact, the Segment, the news Topic and the marker, and sends the `waitlist.joined` Event.
The marker stays in the last Contact write. A post after a failed write repeats the plan. A lost Event does not fail the post, and nothing sends it again.

An address that is on the list already causes no write.
A Contact of another list that is not unsubscribed joins too. This path never sends `unsubscribed`, so it cannot undo an unsubscribe.

### D2. Ask by email only before a person comes back

A person left when the Contact is unsubscribed, or when a stored marker has the news Topic on `opt_out`.
The form does not bring that person back. It sends the confirmation email of `ADR 0034 D3`, and only a press on Confirm subscribes the person again.
Without this rule, anyone who knows the address can undo the choice.

### D3. Give each post the same reply

A new, a known, a returning and a trapped post get `joined` with the same status, headers and body. The page tells a person who left before to press the link in the email.
A refused email does not change the reply, because only a person who left needs an email. The log shows the failure.
The email to a person who left uses no count that other people share. Such a count shows who left, because another person can fill it and look at the next reply. One address still gets one email in 24 hours.
The time of the reply can still differ, because the number of Resend calls differs.

### D4. Limit the posts, not only the emails

All networks together can send 1,000 posts of the new form in one day, so they add 1,000 people at most. Each post with a valid address counts, also for a known address. A place that came back would show who is on the list. The limits for each network stay. In a Redis outage each API machine counts its own 1,000.
The 80 emails a day of `ADR 0034 D2` now hold only for the first form. Each post of that form counts too, also when Resend sends no second email. Otherwise the count shows that a person who left already got an email from the new form.

### D5. Keep the promise of the first form

The form version `2026-12-23` told people that an email comes first. A post with that version still sends the email and writes nothing.
The Contact stores the form version, so the record shows which promise each person saw.

## Consequences

- The proof of consent is the form version, the time and the text of that version. It does not show who typed the address. Only a press on Confirm sets `waitlist_confirmed_at`, so the record never calls an address confirmed when it is not.
- The first Broadcast can have more bounces than a confirmed list. The runbook gives the limit and the order.
- A Contact of another list can get the news Topic and no marker when the last write fails. If that person then turns off only the news, a later post turns it on again.
- A deleted address is a new address. Anyone can add it again with the form.
- The privacy notice tells a person what to do when another person typed the address.

## Rejected

- One click in the email. It proves that the address is real, but it keeps the email step that the owner removed.
- A welcome email after each join. It finds typing errors early, but it adds an email that nobody asked for.
- No email for people who left. They then have no way back through the form.
