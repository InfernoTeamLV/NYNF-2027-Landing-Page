# New Year New Fire

Landing page for the INFERNO Hot Pilates 21-day challenge. Astro builds it to plain HTML and CSS, plus one small script for the form. Sign-ups go to `functions/api/signup.ts`, which checks them and passes them to Coach Engine.

## Run it

Needs Node 22.23.4 or newer.

    npm install
    cp .env.example .env    # demo form, sends nothing
    npm run dev             # work on it locally
    npm run build           # check types and build into dist/

## Put it online (Cloudflare Pages)

1. In Cloudflare, create a Pages project from this repository.
2. Build command: `npm run build`. Output directory: `dist`.
3. Add these under the project's variables and secrets, for Production:
   - `SIGNUP_WEBHOOK`, as a **secret**: the inbound webhook link of the "NYNF-00 Landing Page Sign-Ups" workflow in Coach Engine.
   - `SITE_URL`: the page's address, for example `https://example.com`. Link previews need it.
4. Deploy again after changing either one.

Until `SIGNUP_WEBHOOK` is set, the form asks people to sign up at the front desk.

## Keep the webhook link private

Anyone who has the link can add contacts to Coach Engine. Never commit it, and never put it in a setting that starts with `PUBLIC_`. If it leaks, make a new webhook trigger in the workflow and update the secret.

## What Coach Engine receives

One JSON entry per sign-up, with the same fields for everyone:

| Field | Value |
| --- | --- |
| `source` | `New Year New Fire` |
| `type` | `member` or `non-member` |
| `first_name`, `last_name`, `email` | As typed |
| `phone` | Like `+17025550142` |
| `challenge_texts` | `yes` or `no`; `not asked` for non-members |
| `lives_local_and_new`, `service_texts` | `yes`; `not asked` for members |
| `marketing_texts` | `yes` or `no` |
| `marketing_sms_consent` | The exact option text of the "Marketing SMS consent" checkbox in Coach Engine, or empty |

## Change the content

Links, ticket rules and friend rules are in `src/config/site.ts`. Photos are in `src/assets/photos/`; replace one under the same name and the build makes every size and format.

## Tests

    npx playwright install chromium
    npm test

They cover accessibility, sideways scrolling, and the form through to a stand-in for Coach Engine, at phone, tablet and desktop sizes. Nothing is sent to the real one.
