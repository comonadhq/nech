# Waiting list

## When

Use this procedure to open, close or delete the waiting list on `nech.ai`. Also use it to send the invitation.

## Prepare Resend

Do these steps before you set the key. The sign-up and the confirm step fail when an object is missing.

1. Create the Segment for the waiting list.
2. Create one public Topic for news with the default `opt_out`. This default is permanent.
3. Create the Contact properties `waitlist_submitted_at` (number), `waitlist_confirmed_at` (string), `waitlist_form_version` (string) and `waitlist_agents` (string). Set no fallback value, because a fallback looks like a stored marker.
4. Create the Event `waitlist.joined`.
5. Keep open tracking and click tracking off.
6. Create a key with `full_access`. A sending key cannot write a Contact.

## Open the list

1. Make sure that `https://nech.ai/privacy` answers 200 and names Resend and the United States.
2. Set `NECH_RESEND_API_KEY`, `NECH_WAITLIST_FROM`, `NECH_WAITLIST_SEGMENT_ID` and `NECH_WAITLIST_NEWS_TOPIC_ID` on the API in one command. The API refuses to start with only part of these values.
3. Make sure that `POST /v1/waitlist` no longer answers `not_open`.
4. Set `NEXT_PUBLIC_NECH_WAITLIST_OPEN=true` on the web project. Build the web app again with `vercel redeploy <production URL> --target production`, because a build holds the flag.
5. Join with `delivered+<word>@resend.dev`. The page says that you are on the list, and no email arrives. Do the checks of Verify, and then delete that Contact.

## Change the form text

1. Add the new version to `WAITLIST_FORM_VERSIONS` and keep the old one.
2. Deploy the API before the web app. The API refuses a form version that it does not know.

## Close the list

1. Remove `NEXT_PUBLIC_NECH_WAITLIST_OPEN`. Deploy the web app.
2. Wait 24 hours, because confirmation links stay valid for that time.
3. Remove the four API values in one command.

## Send the invitation

1. Turn sign-up on in Supabase.
2. Create an account with a new address to make sure that sign-up works.
3. Write one Broadcast for the waiting list Segment. Select the news Topic. A Broadcast with no Topic ignores the Topic choice of each person.
4. Put `{{{RESEND_UNSUBSCRIBE_URL}}}` in the text as a link. Add the company line from the site footer.
5. Send a test to your own address. Press the unsubscribe link, and make sure that Resend shows the change.
6. Only a Contact with `waitlist_confirmed_at` has a confirmed address. Read the others and delete clear typing errors, such as `gmial.com`.
7. Move about 50 people out of the waiting list Segment into a second Segment, so that nobody gets two invitations. Send the Broadcast to the second Segment first. Resend can pause the account above 4% of bounces or 0.08% of complaints, and that account also sends the mail of other products.
8. When both rates stay low for one hour, send the Broadcast to the waiting list Segment.
9. Examine both rates again after the first hour. Send no more mail while Resend shows a warning for one of them.

## Delete the list

Delete the Contacts of both Segments 12 months after the invitation. The privacy notice states this period.
When one person asks for deletion, delete that Contact in Resend on the same day.
Tell that person that anyone can add a deleted address again with the form. Offer to keep the address as an unsubscribed Contact with no agents. Another person who types that address can then still cause one email with a link in 24 hours, so say that too.
If that person got a confirmation email less than 24 hours before, look again after 24 hours. Until then the old link can create the Contact again.

## Verify

Examine the new Contact in Resend. It has the Segment, the news Topic and each property except `waitlist_confirmed_at`. Only a press on Confirm sets that one.
Submit the same address again. The Contact does not change, and no email arrives.
Unsubscribe the Contact in Resend, and submit the address again. The page gives the same reply, the Contact stays unsubscribed, and Resend shows one email with a link.
Open that email in Resend, because a test address has no inbox. Press Confirm on the page of the link. The Contact is subscribed again.
