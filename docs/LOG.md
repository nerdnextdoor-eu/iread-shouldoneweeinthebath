# Decisions and time log

For the project report and the pro-bono invoice. Fill in the time column as you go.

| Date | Decision or step | Why | Time (h) |
|---|---|---|---|
| 2026-10-08 to 10-23 | Research and design (hosting, counter, guestbook options) | See the design doc in NND Projects: `claude/book-qr-guestbook-design.md` | |
| 2026-10-23 | Three iterations, each tested with Caroline: 1 poem + counter, 2 country display, 3 guestbook | Keep each step small and showable | |
| 2026-10-23 | Host on Netlify (legacy free plan) | Keeps everything in one place; counter on the same address so ad blockers leave it alone | |
| 2026-10-23 | Own counter (Netlify Function + Blobs), not GoatCounter | GoatCounter is likely blocked by ad blockers | |
| 2026-10-24 | Record country from iteration 1, display it in iteration 2 | Data starts accumulating from the first scan | |
| 2026-10-24 | Count every page load; nothing stored on readers' devices | Simplest; avoids the cookie-consent question | |
| 2026-10-24 | QR URL carries `?s=qr` | Tells QR scans apart from typed visits | |
| 2026-10-24 | Poem text only, original spelling, "you" underlined | Caroline's choice; the photo can come in a later iteration | |
| 2026-10-24 | Fonts self-hosted instead of loaded from Google Fonts | Readers' phones never contact Google; same fonts | |
| 2026-10-24 | Subdomain `iread.shouldoneweeinthebath.stream`, DNS only at Cloudflare | Caroline owns the domain; proxy would break the country count | |
| 2026-10-24 | Iteration 1 scaffold built and tested (4 counter tests; screenshot at 390px) | | |
| 2026-10-24 | First deploy live at iread.shouldoneweeinthebath.stream | | |
| 2026-10-24 | Found: count rose with no one visiting (3 NL = Clare's refreshes, 6 US = likely automated browsers) | Counter counted every page load, including bots | |
| 2026-10-24 | Show only QR loads (`?s=qr`); skip self-declared bots; keep a separate "humans" tally (visitor scrolled) | Bots don't know the QR URL; scrolling is a strong human signal | |
| 2026-10-24 | Show country names under the caption (most readers first) | Caroline's "worldwide count"; brought forward from iteration 2 | |
| 2026-10-24 | Country display changed to one line per country with counts ("4 from the UK"), max 8 lines + "elsewhere" | Clare's request | |
| 2026-10-24 | Reset endpoint protected by a `RESET_TOKEN` environment variable | Zero the count before the book goes to print | |
| 2026-10-24 | New storage key `counts-v2`; the old test counts are left behind | Clean start; old data was all test visits | |
| 2026-12-13 | Iteration 1 tested by Caroline: all checks passed (phone, PC, friend abroad); colours and fonts approved | Feedback form, iteration 1 test | |
| 2026-12-13 | Poem title without "!": "The Attack of Saliva" | Caroline's feedback | |
| 2026-12-13 | Spelling corrected to "embarrassment" (two r's) | Caroline realised the original was misspelled | |
| 2026-12-13 | `*   *   *   *   *` under the poem; counter moved right below it (no longer a full screen down) | Caroline: counter was "a fair way down" | |
| 2026-12-13 | Guestbook dropped; no photo of the framed poem | Caroline: "I don't want to complicate it" | |
| 2026-12-13 | End marker set in the typewriter font, tighter (`* * * * *`) | The handwriting font drew the stars spiky; Caroline may still pick another option | |
| 2026-12-13 | Guestbook back on as Clare's own project (iteration 3); offered to Caroline once stable; must be removable | Clare: Caroline likely didn't want to burden us | |
| 2026-12-13 | Posts go to our own function, not Netlify Forms | Forms' 100/month limit auto-upgrades and bills; only reCAPTCHA (Google) can be enforced; no country | |
| 2026-12-13 | CAPTCHA: ALTCHA (self-hosted proof-of-work, MIT), cost 2000; honeypot field | Privacy-friendly; ~2-3 s solve vs ~6 s at the example's 5000 | |
| 2026-12-13 | Admin login: Auth0 passwordless email code, one admin, checked by user ID on every request | Clare's choice; no passwords stored by us | |
| 2026-12-13 | Email via Brevo from `notify.shouldoneweeinthebath.stream`; accounts owned by a Proton alias | EU provider; own subdomain keeps Caroline's domain clean; per-project alias keeps clients separate | |
| 2026-12-13 | Guestbook built on branch `iteration-3-guestbook`: functions, admin page, tests (13 new), setup guide `docs/GUESTBOOK.md` | | |
| 2026-12-14 | Privacy page `/privacy/` with contact/removal form (`/api/request`, optional email, deleted with the message); footer link on the page | GDPR Art. 13 asks for the controller's identity and contact details; Clare: no email address on the page | |
| 2026-12-14 | Admin user: password user for testing, email-code user before handover | Auth0 can't create passwordless users in the dashboard | |
| 2026-12-14 | Admin login fixed: Auth0 API needed a client grant (User-Delegated Access) for the app; admin page now shows Auth0's error text | Login bounced back without a visible reason | |
| 2026-12-14 | Auth0 login themed via the no-code editor (colours, Special Elite WOFF with CORS, logo PNG); values in `docs/AUTH0-THEME.md` | Page templates need a custom domain | |
| 2026-12-14 | Confirmations as toasts (guestbook and privacy forms); forms clear for another message | Clare: the thank-you text was easy to miss | |
| 2026-12-14 | Optional confirmation email to readers when their privacy-page message is dealt with; fixed text only; request kept if sending fails | Clare's request; fixed text avoids our domain relaying spam | |
| 2026-12-14 | Optional email on guestbook notes: one fixed-text email on approval, address then dropped | Clare's request | |
| 2026-12-14 | Email sending logs one line per email (sent / missing setting / Brevo's refusal reason) | Notifications didn't arrive on the preview; cause invisible | |
| 2026-12-14 | Admin notification email now sent before the reply (not via waitUntil) | Simpler and certain. The 'missing' emails were Proton filing them as mailing-list mail, not a sending fault | |
| 2026-12-14 | Admin login stays a password user; Caroline gets the Proton inbox and the admin password for testing | Email-code login didn't work on first try; not needed now | |
