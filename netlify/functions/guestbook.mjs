// Netlify Function at /api/guestbook (public)
//
// GET  /api/guestbook              { enabled, entries }  approved messages, newest first
// GET  /api/guestbook?challenge=1  a fresh ALTCHA challenge for the form
// POST /api/guestbook              JSON { name?, message, altcha, website }
//                                  "website" is the honeypot: people never see it,
//                                  simple bots fill it in.
//
// A new message is stored as "pending" and the admin gets an email. Nothing is
// shown on the page until the admin approves it in /admin.
//
// Switched off unless the Netlify setting GUESTBOOK_ENABLED is "true".
// Other settings: ALTCHA_SECRET, BREVO_API_KEY, MAIL_FROM, ADMIN_EMAIL.
import { getStore } from "@netlify/blobs";
import { env, guestbookEnabled } from "../../lib/env.mjs";
import { newChallenge, checkSolution } from "../../lib/captcha.mjs";
import { sendNotification } from "../../lib/notify.mjs";
import {
  STORE, LIMITS, BookFullError, makeEntry, addPending, publicEntries,
  readBook, updateBook, usedChallengeStore, cleanUsedChallenges,
} from "../../lib/guestbook.mjs";

const headers = { "content-type": "application/json", "cache-control": "no-store" };
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers });
const MAX_BODY = 8_000; // bytes; a 280-character message plus the CAPTCHA payload fits easily

export default async (req, context) => {
  if (!guestbookEnabled()) return json({ enabled: false });

  const secret = env("ALTCHA_SECRET");
  const store = getStore({ name: STORE, consistency: "strong" });
  const url = new URL(req.url);

  try {
    if (req.method === "GET") {
      if (url.searchParams.has("challenge")) {
        if (!secret) return json({ error: "unavailable" }, 503);
        return json(await newChallenge(secret));
      }
      return json({ enabled: true, entries: publicEntries(await readBook(store)) });
    }

    // POST: a reader leaves a message
    const raw = await req.text();
    if (raw.length > MAX_BODY) return json({ error: "too_long" }, 413);
    let body;
    try { body = JSON.parse(raw); } catch { return json({ error: "bad_request" }, 400); }

    // Honeypot filled in: answer as if all went well, store nothing.
    if (body.website) return json({ ok: true });

    const made = makeEntry({ name: body.name, message: body.message, country: context.geo?.country?.code });
    if (!made.ok) return json({ error: made.error }, 400);

    if (!secret || !(await checkSolution(body.altcha, secret, usedChallengeStore(store)))) {
      return json({ error: "captcha" }, 400);
    }

    try {
      await updateBook(store, (book) => addPending(book, made.entry));
    } catch (err) {
      if (err instanceof BookFullError) return json({ error: "busy" }, 503);
      throw err;
    }

    const portalUrl = new URL("/admin/", url.origin).href; // same site the reader used (live or preview)
    // Email and tidy-up run after the reply, so the reader isn't kept waiting.
    const after = Promise.allSettled([
      sendNotification({ apiKey: env("BREVO_API_KEY"), from: env("MAIL_FROM"), to: env("ADMIN_EMAIL"), portalUrl }),
      cleanUsedChallenges(store),
    ]);
    if (context.waitUntil) context.waitUntil(after); else await after;

    return json({ ok: true, maxLength: LIMITS.message });
  } catch (err) {
    console.error(err);
    return json({ error: "unavailable" }, 503);
  }
};

export const config = { path: "/api/guestbook", method: ["GET", "POST"] };
