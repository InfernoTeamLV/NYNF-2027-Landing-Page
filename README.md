# New Year New Fire

Landing page for the INFERNO Hot Pilates 21-day challenge. Astro builds it to plain HTML and CSS, plus one small script for the form. Sign-ups go to `functions/api/signup.ts`, which checks them and passes them to Coach Engine.

## Run it

Needs Node 22.23.4 or newer.

    npm ci
    cp .env.example .env    # demo form, sends nothing
    npm run dev             # work on it locally
    npm run build           # check types and build into dist/

## Put it online with Netlify

1. Import this GitHub repository in Netlify and select the main branch. Leave the base directory empty.
2. The repository sets the build command to `npm run build` and the publish directory to `dist` in netlify.toml. The Node version is pinned in .node-version.
3. Set these environment variables for Production only in Netlify. Leave PUBLIC_DEMO unset.
   - `SIGNUP_WEBHOOK` (Functions scope, mark as secret) holds the inbound link for the "NYNF-00 Landing Page Sign-Ups" workflow. Keep it out of builds, previews and local settings.
   - `SITE_URL` (Builds scope) is the full public address, including https://, for link previews.
4. Redeploy after changes. Confirm Netlify lists the signup function. Its entry point in netlify/functions/signup.ts routes POST /api/signup to the shared handler.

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
