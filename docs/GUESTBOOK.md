# Guestbook: setup, handover and teardown

The guestbook is an add-on (iteration 3). It is **off** unless the Netlify setting
`GUESTBOOK_ENABLED` is `true`. Switched off, or if anything in it breaks, the
section stays hidden and the poem and counter work as before.

## How it works

1. A reader writes a note (first name optional, up to 280 characters) under the counter.
   Optionally they leave an email address to hear when the note is approved; it is never shown,
   and it's dropped on approval (after one fixed-text email) or on deletion.
2. While they type, their browser solves a small puzzle (ALTCHA, self-hosted
   proof-of-work CAPTCHA, no cookies, no tracking). The function checks the answer.
   A hidden "honeypot" field catches simple bots.
3. `/api/guestbook` stores the note as **waiting**, with the reader's country from
   Netlify's geolocation, and emails the admin: "A new guestbook message is waiting"
   with a link to `/admin/`. The email never contains the note itself.
4. The admin signs in at `/admin/` (Auth0, one-time code by email) and approves or
   deletes notes. Approved notes appear on the page, newest first (20 shown).
5. The admin page also shows the reader counter, and can reset it after typing
   `reset_the_counter`.
6. `/privacy/` explains what's stored and has a contact/removal form. Messages go to
   `/api/request` (always on, even when the guestbook is off), wait in the admin page
   under "Messages via the privacy page", and the admin gets the same kind of email.
   The reader's email address is optional. If given, the admin can choose "Done, email
   confirmation": the reader gets a short fixed-text email (it never repeats what they typed,
   so the form can't be used to send other people's words from our domain), then the message
   and address are deleted. If the email fails, the message stays for a retry.

Stored per note: name (if given), note, country code, date and time. No email
address, no IP address, nothing on the reader's device.

| Piece | File |
|---|---|
| Public form and list | `public/index.html` (the second `<script>`) |
| Privacy page and contact form | `public/privacy/index.html`, `public/privacy/privacy.js` |
| Admin page | `public/admin/index.html`, `public/admin/admin.js` |
| Public API | `netlify/functions/guestbook.mjs` → `/api/guestbook`, `/api/request` |
| Admin API | `netlify/functions/admin.mjs` → `/api/admin/*` |
| Logic | `lib/guestbook.mjs`, `lib/captcha.mjs`, `lib/auth.mjs`, `lib/notify.mjs`, `lib/env.mjs` |
| Browser libraries (self-hosted) | `public/vendor/` (ALTCHA 3.9.0, auth0-spa-js 2.31.0; MIT licences included) |
| Storage | Netlify Blobs store `guestbook` (key `book-v1`, plus `altcha-used/*` one-time CAPTCHA keys) |
| Tests | `test/guestbook.test.mjs`, `test/functions.test.mjs` (`npm test`) |

## Services and logins

Owner of both accounts: a Proton alias for this project (e.g. `iread@…`), held by
Nerd Next Door. Keep the alias active as long as the accounts exist: password
resets go to it. **Never put passwords or keys in this repo.**

| Service | Used for | Owner login | Second admin |
|---|---|---|---|
| Brevo (free: 300 emails/day) | Notification email + Auth0's login codes | Proton alias | — |
| Auth0 (free) | Admin login | Proton alias | Clare's main NND address |

## Setup (Clare, one time, about an hour)

Do the steps in this order. Menu names are as the providers' docs describe them in
December 2026; they may have moved slightly. Write each key straight into your password manager.

### 1. Brevo: account and sending domain
1. Sign up at brevo.com with the Proton alias.
2. **Settings → Senders, Domains, IPs → Domains → Add a domain**: `notify.shouldoneweeinthebath.stream`.
3. Choose to add the records **manually** (not "automatically", which asks to log in to Cloudflare).
   Brevo shows a few records (a Brevo code TXT, DKIM, DMARC). Keep the page open.
4. In Cloudflare (Caroline's account) → `shouldoneweeinthebath.stream` → **DNS → Records**:
   add each record exactly as Brevo shows it. All of them are TXT or CNAME records on
   `notify` names; for CNAMEs, set Proxy status to **DNS only**. Don't touch `iread` or the
   existing TXT records.
5. Back in Brevo, **Authenticate**. It can take a while for DNS to update.
6. **Settings → SMTP & API**:
   - **API keys** → Generate: name it `iread-netlify`. This is `BREVO_API_KEY` (step 4).
   - **SMTP**: note the SMTP server, port, login and generate an SMTP key for Auth0 (step 2.7).

Sender address: `noreply@notify.shouldoneweeinthebath.stream`. It needs no inbox:
Brevo says senders on an authenticated domain don't need verifying.

### 2. Auth0: login
1. Sign up at auth0.com with the Proton alias. Pick region **EU** for the tenant.
2. **Applications → Create Application** → "Single Page Web Applications", name `iread admin`.
   In its **Settings**:
   - Allowed Callback URLs, Allowed Logout URLs, Allowed Web Origins — all three get:
     `https://iread.shouldoneweeinthebath.stream/admin/` plus the deploy preview address
     while testing, e.g. `https://deploy-preview-2--iread-shouldoneweeint.netlify.app/admin/`
     (Web Origins without the `/admin/` part).
   - Note **Domain** (e.g. `iread.eu.auth0.com`) and **Client ID**.
3. **Applications → APIs → Create API**: name `iread admin API`, identifier
   `https://iread.shouldoneweeinthebath.stream/api/admin`, signing algorithm **RS256**.
   (The identifier is just a name; nothing is fetched from it.)
   Then in that API's **Application Access** tab: next to `iread admin`, **Edit** → grant
   **User-Delegated Access** (no permissions needed), Save. Without this, login bounces back
   with "Client … is not authorized to access resource server" (Auth0's per-app authorization;
   keep that policy rather than "All apps allowed").
4. **Authentication → Passwordless → Email**: switch on. In Settings, set From to
   `noreply@notify.shouldoneweeinthebath.stream`, turn on **Disable Sign Ups**, save.
   In its Applications tab, enable it for `iread admin`.
5. **Application `iread admin` → Connections**: switch off Google. For testing, keep
   Username-Password-Authentication **on**, with **Disable Sign Ups** on in that database
   connection's settings.
6. **The admin user.** Auth0 can't create passwordless (email code) users from the dashboard
   (Auth0 docs, Passwordless). So, in two stages:
   - *For testing:* **User Management → Users → Create user** on Username-Password-Authentication,
     with the Proton alias and a strong password (password manager). Copy its **user_id**
     (`auth0|…`): this is `ADMIN_USER_ID`. This login doesn't depend on email working.
   - *Status 2026-12-14:* staying with the password user for now; a first try at the email code
     didn't work (not investigated). Caroline gets the Proton inbox and the admin password.
   - *Later, optionally, switch to the email code:* on the passwordless Email connection, turn
     **Disable Sign Ups** off for a moment, sign in once at `/admin/` with the email code (Auth0
     creates the user on first login), turn **Disable Sign Ups** back on. Copy the new user_id
     (`email|…`) into `ADMIN_USER_ID`, redeploy, delete the password user and switch
     Username-Password-Authentication off for the app.
7. **Branding → Email Provider**: use your own provider → SMTP, with Brevo's SMTP server,
   port, login and SMTP key from step 1.6. From: `noreply@notify.shouldoneweeinthebath.stream`.
   Send a test email.
8. **Settings → Tenant Members**: invite Clare's main NND address as an admin (Auth0
   recommends more than one admin).

### 3. Make a CAPTCHA secret
In your password manager, generate a random password of 40+ characters. This is
`ALTCHA_SECRET`. Changing it later only invalidates puzzles in progress.

### 4. Netlify: settings
Site → **Project configuration → Environment variables**. Either add each variable, or
**Import from a .env file** with the values that aren't secret (scope **Functions**, all
deploy contexts; an import gives all its variables the same scopes). Then add
`ALTCHA_SECRET` and `BREVO_API_KEY` by hand and, under Options → Edit, tick
**Contains secret values**. Never put the two secrets in a file or a chat.

| Name | Value |
|---|---|
| `GUESTBOOK_ENABLED` | `true` (the live site only gets the guestbook once this branch is merged) |
| `ALTCHA_SECRET` | from step 3 |
| `BREVO_API_KEY` | from step 1.6 |
| `MAIL_FROM` | `noreply@notify.shouldoneweeinthebath.stream` |
| `ADMIN_EMAIL` | where notifications go: the Proton alias for now |
| `AUTH0_DOMAIN` | from step 2.2, without `https://` |
| `AUTH0_CLIENT_ID` | from step 2.2 |
| `AUTH0_AUDIENCE` | `https://iread.shouldoneweeinthebath.stream/api/admin` |
| `ADMIN_USER_ID` | from step 2.6 (`auth0|…` for testing, `email|…` after the switch) |

Then redeploy the preview (settings only apply to new deploys).

### 5. Test on the preview
1. Open the preview page, leave a note. You get the email within a minute or two.
2. Open `/admin/` on the preview, sign in with the code, approve, check the page, delete.
3. Leave a note while the "I'm not a robot" box is still working; it should still go through.
4. Send a message from `/privacy/`; it appears under "Messages via the privacy page".

Note: previews and the live site share the same storage. Test notes show up on the
live site once it's merged unless deleted, and **resetting the counter on a preview
resets the real counter**.

## If an email doesn't arrive

- Netlify: **Logs → Functions → guestbook** (or admin). Every email writes one line starting
  `guestbook email:`: "sent … (Brevo 201)", "not sent, missing …" (a Netlify setting is
  missing) or "Brevo refused … (status) code: message" with Brevo's own reason.
- Brevo **Settings → Security → Authorized IPs**: Brevo can block API calls from unknown IP
  addresses even with a valid key. Netlify's servers don't have fixed addresses, so either let
  Brevo authorize new IPs automatically or deactivate blocking for the API. The key is stored
  as a Netlify secret and restricted to transactional email.

- Auth0 (login codes): **Monitoring → Logs**, filter on **Failed Sending Notification**; the
  log names the cause (e.g. 535 = wrong SMTP login or key).
- Brevo (both kinds): the transactional email logs in Brevo.
- The "from" address must be on the authenticated domain, in both Auth0's email provider and
  the passwordless Email connection settings. Check the spam folder too.

## Handover to Caroline

Only the portal user changes; the accounts stay with Nerd Next Door.
1. Create Caroline's email-code user the same way as step 2.6 (sign-ups off for a moment, she
   signs in once with her address, sign-ups back on). Copy her user_id.
2. Netlify: set `ADMIN_USER_ID` to her user_id and `ADMIN_EMAIL` to her address. Redeploy.
3. Auth0 → Users: delete the test user (the Proton alias).
4. Send her the link `https://iread.shouldoneweeinthebath.stream/admin/` and tell her:
   sign in with your email, type the code you receive. Suggest she has two-step login
   on her email account: her inbox is the key to the portal.
5. Add `https://iread.shouldoneweeinthebath.stream/admin/` to her phone's home screen if she likes.

If she ever takes over the accounts: Brevo lets you change the account email; Auth0 doesn't,
so invite her as tenant admin and remove the old one.

## Switching off or removing

**Off for a while:** set `GUESTBOOK_ENABLED` to `false`, redeploy. Notes are kept; the admin
page still works.

**Remove completely:**
1. Set `GUESTBOOK_ENABLED` to `false` and redeploy (immediately hides it).
2. Delete the notes: in Netlify's Blobs view, delete the entries of the store `guestbook`.
   If the dashboard doesn't offer that, keep the code one deploy longer with a one-off call to
   `getStore("guestbook").deleteAll()` (a Blobs API method) before removing it.
3. Keep `/privacy/` and `/api/request` for a while (people may still ask about old notes),
   then rewrite the privacy page for the counter alone. In the repo, delete: `netlify/functions/guestbook.mjs`, `netlify/functions/admin.mjs`,
   `lib/guestbook.mjs`, `lib/captcha.mjs`, `lib/auth.mjs`, `lib/notify.mjs`, `lib/env.mjs`,
   `public/admin/`, `public/vendor/`, `test/guestbook.test.mjs`, `test/functions.test.mjs`,
   the guestbook `<section>`, CSS block and second `<script>` in `public/index.html`, the
   `/vendor/*` and `/admin/*` blocks in `netlify.toml`, and `altcha-lib`, `jose` from
   `package.json`. Run `npm test`, merge.
4. Netlify: delete the nine environment variables above.
5. Cloudflare: delete the `notify` records added for Brevo.
6. Delete the Auth0 tenant and the Brevo account, then the Proton alias.

The counter keeps working throughout; its reset is still available with `RESET_TOKEN`.

## Limits and choices

- **CAPTCHA strength:** cost 2000 instead of ALTCHA's example 5000, so phones solve it in a
  few seconds (our choice; see `lib/captcha.mjs`). Moderation is the real filter.
- **Flood guard:** at most 100 notes can wait; more are refused until the admin catches up.
  500 approved notes are kept; older ones drop off.
- **Emails:** one per note. Brevo's free 300/day is far above what a book page needs.
- **Login sessions:** the admin page keeps the login in memory only; after closing the page,
  sign in again (Auth0 may remember the browser for a while and skip the code).
- **Wording to confirm with Caroline:** the whole `/privacy/` page (a draft, not legal advice),
  in particular how she wants to be named as the person responsible.
