# New Year New Fire

Landing page and sign-up for the INFERNO Hot Pilates 21-day challenge. Astro builds the page to plain HTML and CSS with a small script for the form. Netlify Functions check sign-ups, verify Mindbody payments and pass people to Coach Engine.

**Status:** the code is complete and tested against stand-ins. It has never talked to the real Mindbody or Coach Engine. The plan is to launch with staff confirming each payment on `/login` (`PAYMENTS_ENABLED=staff`), and to switch to automatic checks (`true`) later. Until `PAYMENTS_ENABLED` is set, members can sign up and non-members are sent to the front desk.

| Read this | For |
| --- | --- |
| [INTEGRATION-GUIDE.md](INTEGRATION-GUIDE.md) | Connecting Mindbody and Coach Engine, and how verification works |
| [PRODUCTION-CHECKLIST.md](PRODUCTION-CHECKLIST.md) | Everything to confirm before launch |

## Run it

Needs Node 22.23.4 or newer. `.node-version` pins the version that Netlify uses.

    npm ci
    cp .env.example .env    # demo: sends nothing, charges nobody
    npm run dev             # work on it locally
    npm run build           # check types and build into dist/

With `PUBLIC_DEMO=true`, the payment step works as it does when staff confirm payments, with buttons for each outcome: confirmed, still pending, sign-ups close first, expired. The demo runs in the browser only and is left out of normal builds. The server never enrolls a non-member until Mindbody or staff confirm the payment.

## Test it

    npx playwright install chromium    # or set CHROME_PATH to an installed Chrome
    npm test

- `tests/server.spec.ts` runs the real server code against stand-ins for storage, Mindbody and Coach Engine: enrollment, wrong purchases, signatures, duplicates, the deadline, outages and recovery, and the staff page.
- `tests/page.spec.ts` runs the form and checkout in Chrome at phone, tablet and desktop sizes, with accessibility checks, and checks that desktop sections fit one screen.

Tests don't read your settings, so they can't reach a real workflow.

## How it fits together

1. The form posts to `/api/signup`. Members go straight to Coach Engine.
2. A non-member is saved as unpaid, and pays on Mindbody's own page, which opens in a small window on computers and a new tab on phones. The form stays the same size and shows each payment state.
3. Mindbody notifies `/api/mindbody-webhook`. The function looks up the sale and the buyer in Mindbody and matches them to a sign-up.
4. Only then does the sign-up go to Coach Engine, once. The page polls `/api/registration-status` and shows the result.

| Folder | What it holds |
| --- | --- |
| `src/` | The page. Links, ticket rules and friend rules are in `src/config/site.ts`, photos in `src/assets/photos/` |
| `functions/api/signup.ts` | Checks a submission and turns it into a sign-up. Consent rules live here |
| `server/` | Campaign settings, storage, Mindbody, matching, delivery, recovery and the staff page |
| `netlify/functions/` | Thin entry points that give the server code its address, limits and schedule |

| Address | Job |
| --- | --- |
| `POST /api/signup` | Takes a sign-up. Limited to 10 a minute per visitor |
| `POST /api/registration-status` | Tells one browser how its sign-up is doing, by a random token. Returns no personal details |
| `HEAD, POST /api/mindbody-webhook` | Takes Mindbody's signed sale notifications |
| `/staff-alert.html` | An empty page with the Netlify form that emails staff |
| `/login` | Staff page, for seeing every sign-up, confirming payments and for purchases that need a person. Only for the people in `STAFF_LOGINS`. Limited to 20 requests a minute per visitor |
| Every 15 minutes | Retries, looks for missed sales and deletes old details |

## Settings

Netlify reads the build command (`npm run build`) and publish folder (`dist`) from `netlify.toml`, and finds the functions in `netlify/functions` by itself. Sign-ups are kept in Netlify Blobs, which needs no setup or migrations.

| Name | Scope | Needed for |
| --- | --- | --- |
| `SITE_URL` | Builds | Link previews. The full public address, with https:// |
| `SIGNUP_WEBHOOK` | Functions, secret | All sign-ups. The inbound link of NYNF-00 |
| `STAFF_LOGINS` | Functions, secret | The staff page. One `username:temporary-password` per person, separated by commas. Each password has at least 16 characters, without spaces or commas, and is replaced at the first login |
| `ALERT_WEBHOOK` | Functions, secret | Optional second place for staff alerts, besides email |
| `PAYMENTS_ENABLED` | Functions | `staff` opens non-member sign-ups, and staff confirm each payment on `/login`. `true` checks payments with Mindbody instead. Set it last |
| `MINDBODY_API_KEY`, `MINDBODY_SITE_ID`, `MINDBODY_SERVICE_ID`, `MINDBODY_STAFF_USERNAME`, `MINDBODY_STAFF_PASSWORD`, `MINDBODY_WEBHOOK_SIGNATURE_KEY` | Functions, secret | Automatic payment checks only (`true`). All six are required |

Set them for Production only, and never set `PUBLIC_DEMO` online. Changes need a new deploy.

Anyone with a Coach Engine webhook link can add contacts. Never commit one or put it in a `PUBLIC_` setting. If a link leaks, make a new webhook trigger in the workflow and update the setting.

## Known limitations

- Alert emails go through Netlify Forms, whose spam filter can hold one back. `/login` is the complete list. Netlify keeps a copy of each alert, with the person's name, phone and email, until someone deletes it.
- Membership is self-reported. Nothing checks it against Mindbody.
- Mindbody's checkout opens outside the form and doesn't return a reference to us, so purchases are matched by email, phone and name. Unclear ones wait for staff on `/login`.
- A declined or abandoned payment sends no signal. The person can open checkout again.
- While staff confirm payments, nobody is enrolled until someone opens `/login`, and the site can't tell if staff confirmed the wrong person.
- A refund after enrollment changes nothing here. Staff remove the person from the workflows.
- When Coach Engine doesn't answer, nobody can know if it received the sign-up. Those wait for staff instead of risking a second enrollment.
- `npm audit` lists warnings in build-only packages under Astro. They don't run on the live site. Don't use `npm audit fix --force`, which changes major versions.
