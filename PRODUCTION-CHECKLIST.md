# Production checklist

Nothing here is ticked, because none of it has been verified on live accounts.

## Settings (Netlify, Production only)

- [ ] `SITE_URL` is the final address
- [ ] `SIGNUP_WEBHOOK` is set, marked as secret, scope Functions
- [ ] `STAFF_LOGINS` is set, with one login per person and a random temporary password of at least 16 characters for each
- [ ] `PUBLIC_DEMO` is **not** set anywhere on Netlify
- [ ] Deploy previews have none of the secrets
- [ ] All functions show in Netlify: signup, registration-status, mindbody-webhook, review, upkeep (scheduled)

## Domain

- [ ] The domain is decided and connected, with HTTPS
- [ ] `SITE_URL` and the Mindbody `webhookUrl` use that same domain

## Workflows

- [ ] NYNF-00 is published, and its member and non-member routes still work
- [ ] NYNF-01 and 14DAY-01 are published
- [ ] No other trigger starts 14DAY-01 for the same purchase

## Consent

- [ ] "Marketing SMS consent" has exactly the option text in `consentOption`
- [ ] A test contact **with** consent keeps it after an entry with an empty value
- [ ] A member entry never sets marketing consent

## Staff-confirmed payments (`PAYMENTS_ENABLED=staff`)

- [ ] The owner agrees, and someone is named to check payments every day through January 4th
- [ ] That person can see a client's purchases in Mindbody
- [ ] They have the `/login` address and a temporary password, and chose their own at the first login on the live site
- [ ] Form detection is on, and a test sign-up sends an alert email to everyone who should get one
- [ ] `PAYMENTS_ENABLED=staff` is set last

## Mindbody, for automatic checks only


- [ ] The live API key and site activation are approved
- [ ] API costs are confirmed with Mindbody
- [ ] The staff login can read sales and client contact details
- [ ] `MINDBODY_SERVICE_ID` matches the item on a real sale of this pricing option
- [ ] The pricing option costs $98 before tax and is sold online, and its link opens on phones
- [ ] All six Mindbody settings are in place
- [ ] The subscription is active and points at the live address
- [ ] `PAYMENTS_ENABLED=true` is set last

## Live payment test

This needs the owner's go-ahead. It's a real charge and it sends real messages.

- [ ] One non-member sign-up and $98 purchase with details that you control
- [ ] With `staff`: they show on `/login`, and nothing is sent until staff press the button
- [ ] With `true`: the page changes to "You're in" by itself
- [ ] The person is in NYNF-01 and 14DAY-01, once each
- [ ] With `true`: the payment type name was recognized, and the sale didn't go to `/login`
- [ ] A purchase without the form stays out of the challenge
- [ ] The test charge is refunded and the test contact removed

If any of these fail, unset `PAYMENTS_ENABLED` and deploy. Non-members then see the front desk message, and members can still sign up.

## Security

- [ ] No webhook link, key or password is in Git, the page source or the logs
- [ ] With `true`: a notification without a valid signature gets 401
- [ ] `/login` turns away a wrong password and a username that is not on the list, and `/review` does not exist
- [ ] Someone will delete the `staff-alert` submissions in Netlify after the campaign
- [ ] The studio agrees with how long details are kept (7 days unpaid, 30 days finished)

## The page

- [ ] Hero has no dark margins, and each section fits the screen, on a laptop and a wide monitor
- [ ] Form and checkout work on a real iPhone and Android phone
- [ ] The whole form works with the keyboard alone

## Every day during the campaign

- [ ] Someone is named to open `/login` once a day, and on January 3rd and 4th more often
- [ ] The front desk knows how to find a Mindbody sale number and look someone up in Coach Engine
- [ ] The front desk knows what to tell someone who paid after the deadline: they have the 14 Day Experience, but not the challenge
- [ ] The front desk knows the refund and eligibility rules. The site doesn't state any
- [ ] Someone looks at the Netlify function logs after launch and after each deploy
