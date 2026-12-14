// Netlify Function for the admin portal (/admin)
//
// GET  /api/admin/config         public: what the login page needs (Auth0 domain,
//                                client ID, API identifier). None of it is secret.
// Everything below needs a valid Auth0 access token of the admin (see lib/auth.mjs):
// GET  /api/admin/entries        { enabled, pending, approved, requests }
// POST /api/admin/approve        { id }   if the writer left an email address, they get a
//                                         fixed-text email; the address is then dropped.
//                                         Reply includes emailed: true/false/null.
// POST /api/admin/delete         { id }   a note or a request (deleting a request
//                                         also deletes any email address in it)
// POST /api/admin/resolve        { id }   a request: email the reader a fixed-text
//                                         confirmation, then delete the request.
//                                         If the email fails, the request is kept.
// GET  /api/admin/counts         the reader counter, all of it
// POST /api/admin/reset-counter  { confirm: "reset_the_counter" }
//
// Settings: AUTH0_DOMAIN, AUTH0_CLIENT_ID, AUTH0_AUDIENCE, ADMIN_USER_ID.
import { getStore } from "@netlify/blobs";
import { env, guestbookEnabled } from "../../lib/env.mjs";
import { requireAdmin, NotAllowed } from "../../lib/auth.mjs";
import { STORE, readBook, updateBook, approve, remove } from "../../lib/guestbook.mjs";
import { readCounts, resetCounts } from "../../lib/tally.mjs";
import { sendConfirmation, sendApproved } from "../../lib/notify.mjs";

const headers = { "content-type": "application/json", "cache-control": "no-store" };
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers });

export const RESET_PHRASE = "reset_the_counter";

const auth0 = () => ({
  domain: env("AUTH0_DOMAIN"),
  clientId: env("AUTH0_CLIENT_ID"),
  audience: env("AUTH0_AUDIENCE"),
});

async function readJson(req) {
  const raw = await req.text();
  if (raw.length > 2_000) return null;
  try { return JSON.parse(raw); } catch { return null; }
}

export default async (req, context) => {
  const action = context.params?.action ?? new URL(req.url).pathname.split("/").pop();

  if (action === "config" && req.method === "GET") {
    const { domain, clientId, audience } = auth0();
    if (!domain || !clientId || !audience) return json({ error: "not_configured" }, 503);
    return json({ domain, clientId, audience });
  }

  try {
    await requireAdmin(req, { ...auth0(), adminUserId: env("ADMIN_USER_ID") });
  } catch (err) {
    if (err instanceof NotAllowed) return json({ error: "forbidden" }, 403);
    throw err;
  }

  const book = () => getStore({ name: STORE, consistency: "strong" });
  const counter = () => getStore({ name: "reader-counts", consistency: "strong" });

  try {
    if (req.method === "GET" && action === "entries") {
      const { pending, approved, requests } = await readBook(book());
      return json({ enabled: guestbookEnabled(), pending, approved, requests });
    }
    if (req.method === "GET" && action === "counts") {
      return json(await readCounts(counter()));
    }
    if (req.method === "POST") {
      const body = await readJson(req);
      if (!body) return json({ error: "bad_request" }, 400);

      if (action === "approve") {
        if (typeof body.id !== "string") return json({ error: "bad_request" }, 400);
        const email = (await readBook(book())).pending.find((e) => e.id === body.id)?.email;
        const { pending, approved, requests } = await updateBook(book(), (b) => approve(b, body.id));
        let emailed = null;
        if (email && approved.some((e) => e.id === body.id)) {
          emailed = await sendApproved({
            apiKey: env("BREVO_API_KEY"), from: env("MAIL_FROM"), to: email, siteUrl: new URL("/", req.url).href,
          });
        }
        return json({ pending, approved, requests, emailed });
      }
      if (action === "delete") {
        if (typeof body.id !== "string") return json({ error: "bad_request" }, 400);
        const { pending, approved, requests } = await updateBook(book(), (b) => remove(b, body.id));
        return json({ pending, approved, requests });
      }
      if (action === "resolve") {
        if (typeof body.id !== "string") return json({ error: "bad_request" }, 400);
        const request = (await readBook(book())).requests.find((r) => r.id === body.id);
        if (!request) return json({ error: "not_found" }, 404);
        if (!request.email) return json({ error: "no_email" }, 400);
        const sent = await sendConfirmation({
          apiKey: env("BREVO_API_KEY"), from: env("MAIL_FROM"), to: request.email,
          siteUrl: new URL("/", req.url).href,
        });
        if (!sent) return json({ error: "email_failed" }, 502);
        const { pending, approved, requests } = await updateBook(book(), (b) => remove(b, body.id));
        return json({ pending, approved, requests });
      }
      if (action === "reset-counter") {
        if (body.confirm !== RESET_PHRASE) return json({ error: "confirm" }, 400);
        return json(await resetCounts(counter()));
      }
    }
    return json({ error: "not_found" }, 404);
  } catch (err) {
    console.error(err);
    return json({ error: "unavailable" }, 503);
  }
};

export const config = {
  path: "/api/admin/:action",
  method: ["GET", "POST"],
};
