# Integration guide

Nothing in this guide has been done on a live account yet. Screens can differ a little from the labels here. Secret values go straight from their source into Netlify, never into chat, files or Git.

## Who ends up where

| Situation | NYNF-01 | 14DAY-01 |
| --- | --- | --- |
| Member signs up | Yes | No |
| Non-member signs up and pays before the deadline | Yes | Yes |
| Non-member signs up, pays after the deadline | No | No |
| Non-member signs up, doesn't pay | No | No |
| Someone buys the 14 Day Experience without using this form | No | Not from here |

NYNF-00 is the only way into the challenge. Don't let a second trigger start 14DAY-01 for the same sale.

## Two ways to confirm payments

`PAYMENTS_ENABLED` decides. Nobody goes to Coach Engine unpaid in either mode.

| Value | Who checks the payment | Needs |
| --- | --- | --- |
| `staff` | A person, on `/login` | `SIGNUP_WEBHOOK` and `STAFF_LOGINS`. No Mindbody settings |
| `true` | The site, with Mindbody's API | Those two, and the whole Mindbody part below |
| Not set | Nobody. Non-members are sent to the front desk | |

### Staff mode, step by step

1. A non-member fills in the form, pays on Mindbody's page and is told that the team confirms payments by hand.
2. Staff open `/login` at least once a day and look up each person under "Did they pay?" in Mindbody. Look for The Inferno 14 Day Experience at $98, paid before sign-ups closed.
3. If it's there, tick the box and press **Paid, start their texts**. That sends the person to NYNF-00 once, and texts go out. It can't be undone from the page.
4. If it isn't there, leave them. An unpaid sign-up is deleted after 7 days, and the page shows when.

On the morning of January 4th, check everyone who is left once more. Staff can still confirm someone after the deadline, so check the purchase time in Mindbody: the site can't do that in this mode.

### Logins and email alerts

- Staff open `/login` and sign in. Nothing on the site links there, and search engines are told to skip it. After signing in they see the list at the same address.
- `STAFF_LOGINS` holds one login per person, with a **temporary** password, like `jordan:first-temporary-password,casey:second-temporary-password`. Nobody else can get in, and a wrong username gets the same answer as a wrong password. Temporary passwords need at least 16 characters, without spaces or commas. Weaker ones are skipped.
- At the first login everyone has to choose their own password, with at least 12 characters. The temporary one stops working then. Only a salted hash of the new one is stored, in Netlify Blobs.
- Test deploys have their own storage, so a password chosen there doesn't count on the live site. The temporary one works there once more.
- The page shows who confirmed each payment. A session lasts 12 hours.
- Forgotten password: put a new temporary one in `STAFF_LOGINS` and deploy. To shut someone out, remove their login and deploy. Both end their session.
- The page lists members too, and says whether Coach Engine has each sign-up.
- Staff get an email for each new member and non-member sign-up, with the name, phone number and email address. Netlify Forms sends it, and keeps a copy under **Forms** that isn't deleted after 30 days. Delete those by hand after the campaign. `ALERT_WEBHOOK` never gets personal details. In Netlify, open **Forms** and select **Enable form detection** before a deploy. After that deploy, add an email notification for the form `staff-alert` under **Forms > Submission notifications**. An address that isn't on the Netlify team has to confirm it first.
- An email can be held back as spam, so still open `/login` every day.

To switch to automatic checks later, finish the list on `/login` first, then set up Mindbody and change the value to `true`.

## Mindbody

This part is only for automatic checks.

The checkout link is in `server/campaign.ts`. The form's payment step opens Mindbody's own page, in a small window on computers and a new tab on phones. Branded Web tools can't put the payment itself in this form: their Pricing widget shows the product on the page, but sign-in and payment still open in a separate tab. Forcing that page into a frame isn't supported, so we don't. Card details never touch this site.

### What you need from Mindbody

1. **A developer account and live access.** Sign in at developers.mindbodyonline.com. Live access to the studio's site needs an API key and an activation that the studio owner approves. An existing integration for this studio may already have both, so check before requesting new ones. Sandbox access (site -99) isn't enough.
2. **An API key** for this site alone: `MINDBODY_API_KEY`. A separate key can be replaced without breaking other tools.
3. **The studio's site ID**: `MINDBODY_SITE_ID`.
4. **A staff login for the API** that can view sales and client contact details, and nothing else if Mindbody allows it: `MINDBODY_STAFF_USERNAME` and `MINDBODY_STAFF_PASSWORD`. Don't use an owner's login.
5. **The pricing option's ID**: `MINDBODY_SERVICE_ID`. Get it from Public API v6, `GET /sale/services`, as the `ProductId` of The Inferno 14 Day Experience. It's a number, not the `po_…` part of the checkout link. Confirm it against a real sale: it must equal `PurchasedItems[].Id` in `GET /sale/sales`.

Ask Mindbody about API call costs. Reports conflict. This site makes about 3 calls per sale at the studio, because every sale has to be looked up to see what it was, plus one search an hour while somebody is waiting to pay.

### Sale notifications

Do this after the site is deployed, because Mindbody checks the address first. A developer runs these against `https://mb-api.mindbodyonline.com/push/api/v1` with the `API-Key` header:

1. `POST /subscriptions` with `eventIds: ["clientSale.created"]`, `eventSchemaVersion: 1`, a `referenceId` of your choice, and `webhookUrl: https://<site>/api/mindbody-webhook`.
2. The answer has `messageSignatureKey`. Mindbody shows it once. Put it in Netlify as `MINDBODY_WEBHOOK_SIGNATURE_KEY` and deploy.
3. `PATCH /subscriptions/{id}` with `{"Status": "Active"}`.

Between steps 1 and 3 the address answers 503 to notifications, which is expected. Mindbody can switch a subscription off after repeated failures, so check its status before launch.

### How a payment is verified automatically

A notification only says "look at sale 123". The function then:

1. Checks Mindbody's signature on the message, the event type and the site ID.
2. Saves the sale ID, so nothing is lost and repeats do nothing.
3. Reads the sale from Mindbody: the right pricing option, one of it, $98 before tax, no discount, not returned, bought for the buyer, fully paid by card.
4. Reads the buyer and looks for an unpaid sign-up where at least two of email, phone and name match, and no other person could match.
5. Uses Mindbody's own sale time for the deadline.

Anything unclear goes to `/login`. A purchase that matches nobody is ordinary business and is left alone. The browser's word, a return link or a customer's click never counts.

Verify the payment type names with the first real sale. `isCardPayment` in `server/purchases.ts` recognizes common card names. An unknown name goes to review, so nobody is lost or enrolled by mistake.

## Zapier

Not used. Mindbody's public tools reach Netlify directly, and Zapier has no public Mindbody sale trigger. That leaves one system fewer to watch.

## Coach Engine

**NYNF-00 Landing Page Sign-Ups** exists already: inbound webhook, create contact, then member or non-member. Its link goes in `SIGNUP_WEBHOOK`. No new branches are needed.

### What Coach Engine receives

| Field | Value |
| --- | --- |
| `source` | `New Year New Fire` |
| `type` | `member` or `non-member` |
| `first_name`, `last_name`, `email` | As typed |
| `phone` | Like `+17025550142` |
| `challenge_texts` | `yes` or `no` for members, `not asked` for non-members |
| `lives_local_and_new`, `service_texts` | `yes` for non-members, `not asked` for members |
| `marketing_texts` | `yes` or `no` for non-members, always `no` for members |
| `marketing_sms_consent` | The exact option text of the "Marketing SMS consent" checkbox, or empty |

### Consent

- Members aren't asked about marketing. The server ignores any marketing answer in a member entry.
- For non-members the box is never preselected. Ticked sends the exact option text. The text is `consentOption` in `functions/api/signup.ts` and must match Coach Engine letter for letter.
- Not ticked sends an empty value. It must not remove consent that someone gave earlier. Coach Engine doesn't document what an empty value does to a checkbox, so **test it**: use a test contact that has the consent, send an entry with an empty value, and check that the consent is still there. If it's gone, stop and map the field only when it has a value, before launch.
- The time and text version of each answer are kept with the sign-up while it exists (`server/registrations.ts`).

## Duplicates

- Clicking twice, or sending the same member form again, gives one enrollment.
- A repeated notification finds the saved sale and stops.
- One sale can enroll one sign-up, and one sign-up can use one sale. Conditional writes keep that true when two run at once.
- Someone who fills in the form again before paying has one active sign-up, the newest.

## When something fails

| What happened | What the site does | What staff do |
| --- | --- | --- |
| Mindbody is slow or down | Checks the sale again every 15 minutes for a day, then asks for review | Look at `/login` |
| A notification never arrives | Looks through recent sales every hour while someone is waiting | Nothing |
| Coach Engine refuses an entry | Sends it again every 15 minutes, up to 50 times | Look at `/login` if it's still there after an hour |
| Coach Engine doesn't answer | Stops, because it may have arrived | Look the person up in Coach Engine, then press the matching button on `/login` |
| Paid with other details | Leaves the sale alone | Enter the Mindbody sale number next to the person on `/login` |
| Paid after the deadline | Enrolls nobody and shows the sale on `/login` | Contact the buyer |
| Wrong amount, gift card, two possible people | Asks for review | Decide on `/login` |

Each new review also sends a staff alert by email, and to `ALERT_WEBHOOK` if that's set.

## Deadline and stored details

Sign-ups close at 12:00 AM Pacific on Monday, January 4, 2027. There is no grace period:

- The form closes, the server refuses new sign-ups, and the payment step hides its pay button.
- A payment made before that moment still counts if the news arrives later.
- Mindbody's page can't be closed from here. Someone who opened it before midnight can still pay after it. Mindbody then sells them the 14 Day Experience like any other purchase, but they aren't enrolled in anything. The page tells them so, and with automatic checks the sale shows on `/login` so that staff can contact them. With automatic checks, staff can't enroll it either.
- To stop those sales too, take the pricing option offline in Mindbody at midnight. That also stops ordinary online sales of it.

Unpaid sign-ups are deleted after 7 days and finished ones after 30. Sale numbers without personal details stay 90 days, to catch repeats. Sign-ups that still need staff are kept until someone handles them. These are defaults, in `server/registrations.ts` and `server/upkeep.ts`.

## Use it for another campaign

1. Add a campaign to `server/campaign.ts` with a new `id`, source, closing time, price and checkout link, and point `current` at it.
2. Update the page: dates, texts and `src/components/SignUp.astro`. The price and dates in the page text are written out by hand.
3. Set `MINDBODY_SERVICE_ID` and `SIGNUP_WEBHOOK` for the new offer and workflow.
4. Finish or clear everything on `/login` first. Old sign-ups keep their campaign `id`, so they can't match new sales, but deliveries still waiting would go to the new webhook.
