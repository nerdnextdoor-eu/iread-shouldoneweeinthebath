// Netlify Function for the public side of the guestbook and the privacy page.
//
// /api/guestbook (only when the Netlify setting GUESTBOOK_ENABLED is "true")
//   GET               { enabled, entries }  approved notes, newest first
//   GET ?challenge=1  a fresh ALTCHA challenge for the form
//   POST              JSON { name?, message, email?, altcha, website }
//                     email: optional, so the writer hears when the note is approved.
//                     "website" is the honeypot: people never see it, simple bots fill it in.
//   A new note is stored as "pending" and the admin gets an email. Nothing is shown on
//   the page until the admin approves it in /admin/.
//
// /api/request (always on, so people can ask for removal even after the guestbook closes)
//   GET ?challenge=1  a fresh ALTCHA challenge
//   POST              JSON { about?, message, email?, altcha, website }
//   Stored as an open request for the admin; the admin gets an email (no content).
//
// Other settings: ALTCHA_SECRET, BREVO_API_KEY, MAIL_FROM, ADMIN_EMAIL.
import { getStore } from "@netlify/blobs";
import { env, guestbookEnabled } from "../../lib/env.mjs";
import { newChallenge, checkSolution } from "../../lib/captcha.mjs";
import { sendNotification } from "../../lib/notify.mjs";
import {
  STORE, LIMITS, BookFullError, makeEntry, addPending, makeRequest, addRequest,
  publicEntries, readBook, updateBook, usedChallengeStore, cleanUsedChallenges,
} from "../../lib/guestbook.mjs";

const headers = { "content-type": "application/json", "cache-control": "no-store" };
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers });
const MAX_BODY = 8_000; // bytes; the longest request plus the CAPTCHA payload fits easily

export default async (req, context) => {
  const url = new URL(req.url);
  const isRequest = url.pathname === "/api/request";
  if (!isRequest && !guestbookEnabled()) return json({ enabled: false });

  const secret = env("ALTCHA_SECRET");
  const store = getStore({ name: STORE, consistency: "strong" });

  try {
    if (req.method === "GET") {
      if (url.searchParams.has("challenge")) {
        if (!secret) return json({ error: "unavailable" }, 503);
        return json(await newChallenge(secret));
      }
      if (isRequest) return json({ error: "not_found" }, 404);
      return json({ enabled: true, entries: publicEntries(await readBook(store)) });
    }

    // POST
    const raw = await req.text();
    if (raw.length > MAX_BODY) return json({ error: "too_long" }, 413);
    let body;
    try { body = JSON.parse(raw); } catch { return json({ error: "bad_request" }, 400); }

    // Honeypot filled in: answer as if all went well, store nothing.
    if (body.website) return json({ ok: true });

    // Check the content first, so a typo doesn't use up the reader's CAPTCHA.
    const made = isRequest
      ? makeRequest({ about: body.about, message: body.message, email: body.email })
      : makeEntry({ name: body.name, message: body.message, email: body.email, country: context.geo?.country?.code });
    if (!made.ok) return json({ error: made.error }, 400);

    if (!secret || !(await checkSolution(body.altcha, secret, usedChallengeStore(store)))) {
      return json({ error: "captcha" }, 400);
    }

    try {
      await updateBook(store, (book) => (isRequest ? addRequest(book, made.request) : addPending(book, made.entry)));
    } catch (err) {
      if (err instanceof BookFullError) return json({ error: "busy" }, 503);
      throw err;
    }

    const portalUrl = new URL("/admin/", url.origin).href; // same site the reader used (live or preview)
    // Email and tidy-up finish before the reply: simple and certain, at the cost of
    // ~0.5 s for the reader. Neither can fail the reader's post: it's already saved.
    // (2026-12-14: "missing" notifications turned out to be Proton filing them as
    // mailing-list mail, not a sending problem.)
    await Promise.allSettled([
      sendNotification({
        apiKey: env("BREVO_API_KEY"), from: env("MAIL_FROM"), to: env("ADMIN_EMAIL"),
        portalUrl, kind: isRequest ? "request" : "note",
      }),
      cleanUsedChallenges(store),
    ]);

    return json({ ok: true, maxLength: LIMITS.message });
  } catch (err) {
    console.error(err);
    return json({ error: "unavailable" }, 503);
  }
};

export const config = { path: ["/api/guestbook", "/api/request"], method: ["GET", "POST"] };
