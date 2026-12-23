# New Year New Fire

Landing page and sign-up for the INFERNO Hot Pilates 21-day challenge. Astro builds the page to plain HTML and CSS with a small script for the form. Netlify Functions check sign-ups, verify Mindbody payments and pass people to Coach Engine.

**Status:** the code is complete and tested against stand-ins. It has never talked to the real Mindbody or Coach Engine, so payment isn't live-verified. Until the Mindbody settings exist, members can sign up and non-members are sent to the front desk.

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

With `PUBLIC_DEMO=true`, the payment step has buttons for each outcome: payment works, sign-ups close first, paid after the deadline, still pending, needs a review, expired. A cancelled or declined card keeps showing "Waiting for your payment", because Mindbody sends nothing in that case. The demo runs in the browser only and is left out of normal builds. The server has no switch that skips payment verification.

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
| `/review` | Staff page for purchases that need a person. Behind a password, limited to 20 requests a minute per visitor |
| Every 15 minutes | Retries, looks for missed sales and deletes old details |

## Settings

Netlify reads the build command (`npm run build`) and publish folder (`dist`) from `netlify.toml`, and finds the functions in `netlify/functions` by itself. Sign-ups are kept in Netlify Blobs, which needs no setup or migrations.

| Name | Scope | Needed for |
| --- | --- | --- |
| `SITE_URL` | Builds | Link previews. The full public address, with https:// |
| `SIGNUP_WEBHOOK` | Functions, secret | All sign-ups. The inbound link of NYNF-00 |
| `REVIEW_PASSWORD` | Functions, secret | The staff page. At least 16 characters |
| `ALERT_WEBHOOK` | Functions, secret | Optional note when a purchase needs a look |
| `PAYMENTS_ENABLED` | Functions | `true` opens non-member sign-ups. Set it last |
| `MINDBODY_API_KEY`, `MINDBODY_SITE_ID`, `MINDBODY_SERVICE_ID`, `MINDBODY_STAFF_USERNAME`, `MINDBODY_STAFF_PASSWORD`, `MINDBODY_WEBHOOK_SIGNATURE_KEY` | Functions, secret | Payment verification. All six are required |

Set them for Production only, and never set `PUBLIC_DEMO` online. Changes need a new deploy.

Anyone with a Coach Engine webhook link can add contacts. Never commit one or put it in a `PUBLIC_` setting. If a link leaks, make a new webhook trigger in the workflow and update the setting.

## Known limitations

- Membership is self-reported. Nothing checks it against Mindbody.
- Mindbody's checkout opens outside the form and doesn't return a reference to us, so purchases are matched by email, phone and name. Unclear ones wait for staff on `/review`.
- A declined or abandoned payment sends no signal. The person sees "Waiting for your payment" and can open checkout again.
- A refund after enrollment changes nothing here. Staff remove the person from the workflows.
- When Coach Engine doesn't answer, nobody can know if it received the sign-up. Those wait for staff instead of risking a second enrollment.
- `npm audit` lists warnings in build-only packages under Astro. They don't run on the live site. Don't use `npm audit fix --force`, which changes major versions.
