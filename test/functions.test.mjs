// End-to-end tests of the two functions, against Netlify Blobs' local test server
// (BlobsServer, see the @netlify/blobs README). Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BlobsServer } from "@netlify/blobs/server";
import { setEnvironmentContext } from "@netlify/blobs";
import { solveChallenge } from "altcha-lib";
import { deriveKey } from "altcha-lib/algorithms/pbkdf2";
import { generateKeyPair, exportJWK, SignJWT, createLocalJWKSet } from "jose";
import { useKeysForTesting } from "../lib/auth.mjs";

const SITE = "https://iread.example";
let server, dir, guestbook, admin, privateKey, emails = [], brevoDown = false;

before(async () => {
  dir = await mkdtemp(join(tmpdir(), "blobs-"));
  server = new BlobsServer({ directory: dir, token: "t" });
  const { port } = await server.start();
  setEnvironmentContext({ edgeURL: `http://localhost:${port}`, uncachedEdgeURL: `http://localhost:${port}`, siteID: "site", token: "t" });

  Object.assign(process.env, {
    GUESTBOOK_ENABLED: "true",
    ALTCHA_SECRET: "test-only-secret",
    BREVO_API_KEY: "test-key",
    MAIL_FROM: "noreply@notify.example",
    ADMIN_EMAIL: "admin@example",
    AUTH0_DOMAIN: "tenant.eu.auth0.com",
    AUTH0_CLIENT_ID: "client123",
    AUTH0_AUDIENCE: `${SITE}/api/admin`,
    ADMIN_USER_ID: "email|admin",
  });

  const pair = await generateKeyPair("RS256");
  privateKey = pair.privateKey;
  const jwk = { ...(await exportJWK(pair.publicKey)), kid: "k", alg: "RS256" };
  useKeysForTesting("tenant.eu.auth0.com", createLocalJWKSet({ keys: [jwk] }));

  // Capture Brevo calls instead of sending email; everything else (the Blobs
  // server) goes through the real fetch.
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (String(url).startsWith("https://api.brevo.com/")) {
      if (brevoDown) return new Response("{}", { status: 500 });
      emails.push(JSON.parse(init.body));
      return new Response("{}", { status: 201 });
    }
    return realFetch(url, init);
  };

  guestbook = (await import("../netlify/functions/guestbook.mjs")).default;
  admin = (await import("../netlify/functions/admin.mjs")).default;
});

after(async () => {
  await server.stop();
  await rm(dir, { recursive: true, force: true });
});

const ctx = (extra = {}) => ({ geo: { country: { code: "GB" } }, waitUntil: undefined, ...extra });

async function callGuestbook(method, { query = "", body, path = "/api/guestbook" } = {}) {
  const req = new Request(`${SITE}${path}${query}`, {
    method, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
  const res = await guestbook(req, ctx());
  return { status: res.status, body: await res.json() };
}

async function solvedPayload() {
  const { body: challenge } = await callGuestbook("GET", { query: "?challenge=1" });
  const solution = await solveChallenge({ challenge, deriveKey });
  return btoa(JSON.stringify({ challenge, solution }));
}

async function adminToken(sub = "email|admin") {
  return new SignJWT({}).setProtectedHeader({ alg: "RS256", kid: "k" })
    .setSubject(sub).setIssuer("https://tenant.eu.auth0.com/").setAudience(`${SITE}/api/admin`)
    .setIssuedAt().setExpirationTime("1h").sign(privateKey);
}

async function callAdmin(method, action, { body, token } = {}) {
  const headers = token ? { authorization: `Bearer ${token}` } : {};
  const req = new Request(`${SITE}/api/admin/${action}`, { method, headers, body: body && JSON.stringify(body) });
  const res = await admin(req, { params: { action } });
  return { status: res.status, body: await res.json() };
}

test("full journey: post, email, approve, shown on the page", async () => {
  // Nothing yet
  assert.deepEqual((await callGuestbook("GET")).body, { enabled: true, entries: [] });

  // A reader posts
  const posted = await callGuestbook("POST", { body: { name: "Anna", message: "Loved it!", altcha: await solvedPayload(), website: "" } });
  assert.equal(posted.status, 200, JSON.stringify(posted.body));
  assert.equal(emails.length, 1);
  assert.equal(emails[0].to[0].email, "admin@example");
  assert.match(emails[0].textContent, /https:\/\/iread\.example\/admin\//);
  assert.doesNotMatch(emails[0].textContent, /Loved it/);

  // Not public until approved
  assert.deepEqual((await callGuestbook("GET")).body.entries, []);

  // Admin sees it as pending, with the country from geolocation
  const token = await adminToken();
  const { body: list } = await callAdmin("GET", "entries", { token });
  assert.equal(list.pending.length, 1);
  assert.equal(list.pending[0].country, "GB");

  // Approve -> on the page
  await callAdmin("POST", "approve", { token, body: { id: list.pending[0].id } });
  const { body: page } = await callGuestbook("GET");
  assert.deepEqual(page.entries.map((e) => [e.name, e.message, e.country]), [["Anna", "Loved it!", "GB"]]);

  // Delete -> gone
  await callAdmin("POST", "delete", { token, body: { id: list.pending[0].id } });
  assert.deepEqual((await callGuestbook("GET")).body.entries, []);
});

test("posting without a valid CAPTCHA, reusing one, or an empty message fails", async () => {
  assert.equal((await callGuestbook("POST", { body: { message: "hi" } })).body.error, "captcha");
  const payload = await solvedPayload();
  assert.equal((await callGuestbook("POST", { body: { message: "first", altcha: payload } })).status, 200);
  assert.equal((await callGuestbook("POST", { body: { message: "again", altcha: payload } })).body.error, "captcha");
  assert.equal((await callGuestbook("POST", { body: { message: "  ", altcha: await solvedPayload() } })).body.error, "empty");
  assert.equal((await callGuestbook("POST", { body: "{not json" })).status, 400);
  assert.equal((await callGuestbook("POST", { body: "x".repeat(9_000) })).status, 413);
});

test("honeypot: bots get an 'ok' but nothing is stored", async () => {
  const token = await adminToken();
  const before = (await callAdmin("GET", "entries", { token })).body.pending.length;
  const res = await callGuestbook("POST", { body: { message: "buy pills", website: "http://spam", altcha: "x" } });
  assert.deepEqual(res.body, { ok: true });
  assert.equal((await callAdmin("GET", "entries", { token })).body.pending.length, before);
});

test("admin API refuses strangers; config is public", async () => {
  assert.equal((await callAdmin("GET", "entries")).status, 403);
  assert.equal((await callAdmin("GET", "entries", { token: await adminToken("email|stranger") })).status, 403);
  assert.equal((await callAdmin("POST", "reset-counter", { token: "abc.def.ghi", body: { confirm: "reset_the_counter" } })).status, 403);
  const cfg = await callAdmin("GET", "config");
  assert.deepEqual(cfg.body, { domain: "tenant.eu.auth0.com", clientId: "client123", audience: `${SITE}/api/admin` });
});

test("counter: admin can read it; reset needs the exact phrase", async () => {
  const token = await adminToken();
  const counts = await callAdmin("GET", "counts", { token });
  assert.equal(counts.status, 200);
  assert.ok("qr" in counts.body);
  assert.equal((await callAdmin("POST", "reset-counter", { token, body: { confirm: "reset the counter" } })).body.error, "confirm");
  const reset = await callAdmin("POST", "reset-counter", { token, body: { confirm: "reset_the_counter" } });
  assert.equal(reset.status, 200);
  assert.equal(reset.body.qr.loads, 0);
});

test("switched off: the public API says so and accepts nothing", async () => {
  process.env.GUESTBOOK_ENABLED = "false";
  try {
    assert.deepEqual((await callGuestbook("GET")).body, { enabled: false });
    assert.deepEqual((await callGuestbook("POST", { body: { message: "hi" } })).body, { enabled: false });
  } finally {
    process.env.GUESTBOOK_ENABLED = "true";
  }
});

test("privacy requests work even with the guestbook off; admin sees and deletes them", async () => {
  process.env.GUESTBOOK_ENABLED = "false";
  try {
    const sentBefore = emails.length;
    const { body: challenge } = await callGuestbook("GET", { path: "/api/request", query: "?challenge=1" });
    const solution = await solveChallenge({ challenge, deriveKey });
    const altcha = btoa(JSON.stringify({ challenge, solution }));
    const res = await callGuestbook("POST", { path: "/api/request", body: {
      about: "Anna, December 2026", message: "Please remove my note", email: "anna@example.org", altcha,
    } });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(emails.length, sentBefore + 1);
    assert.match(emails.at(-1).subject, /privacy page/);
    assert.doesNotMatch(JSON.stringify(emails.at(-1)), /anna@example\.org|remove my note/);

    const token = await adminToken();
    const { body } = await callAdmin("GET", "entries", { token });
    const reqs = body.requests.filter((r) => r.email === "anna@example.org");
    assert.equal(reqs.length, 1);
    const after = await callAdmin("POST", "delete", { token, body: { id: reqs[0].id } });
    assert.ok(!JSON.stringify(after.body).includes("anna@example.org"));

    // without a CAPTCHA: refused; bad email: refused before the CAPTCHA is used
    assert.equal((await callGuestbook("POST", { path: "/api/request", body: { message: "x" } })).body.error, "captcha");
    assert.equal((await callGuestbook("POST", { path: "/api/request", body: { message: "x", email: "nope" } })).body.error, "email");
    // GET without challenge isn't a thing
    assert.equal((await callGuestbook("GET", { path: "/api/request" })).status, 404);
  } finally {
    process.env.GUESTBOOK_ENABLED = "true";
  }
});

async function postRequest(fields) {
  const { body: challenge } = await callGuestbook("GET", { path: "/api/request", query: "?challenge=1" });
  const solution = await solveChallenge({ challenge, deriveKey });
  const altcha = btoa(JSON.stringify({ challenge, solution }));
  const res = await callGuestbook("POST", { path: "/api/request", body: { ...fields, altcha } });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const { body } = await callAdmin("GET", "entries", { token: await adminToken() });
  return body.requests.at(-1);
}

test("resolve: reader gets a fixed-text confirmation, then the request is gone", async () => {
  const token = await adminToken();
  const r = await postRequest({ message: "Please remove: <a href=http://spam>cheap pills</a>", email: "reader@example.org" });
  const res = await callAdmin("POST", "resolve", { token, body: { id: r.id } });
  assert.equal(res.status, 200);
  const mail = emails.at(-1);
  assert.equal(mail.to[0].email, "reader@example.org");
  assert.match(mail.subject, /dealt with/);
  assert.doesNotMatch(JSON.stringify(mail), /spam|pills/, "never repeats what the reader typed");
  assert.match(mail.textContent, /https:\/\/iread\.example\/privacy\//);
  assert.ok(!res.body.requests.some((x) => x.id === r.id));
});

test("resolve: if the email fails, the request is kept; no email address means use delete", async () => {
  const token = await adminToken();
  const r = await postRequest({ message: "remove mine", email: "reader2@example.org" });
  brevoDown = true;
  try {
    const res = await callAdmin("POST", "resolve", { token, body: { id: r.id } });
    assert.equal(res.status, 502);
    assert.equal(res.body.error, "email_failed");
  } finally { brevoDown = false; }
  const { body } = await callAdmin("GET", "entries", { token });
  assert.ok(body.requests.some((x) => x.id === r.id), "kept for a retry");
  await callAdmin("POST", "delete", { token, body: { id: r.id } });

  const noMail = await postRequest({ message: "no reply wanted" });
  assert.equal((await callAdmin("POST", "resolve", { token, body: { id: noMail.id } })).body.error, "no_email");
  assert.equal((await callAdmin("POST", "resolve", { token, body: { id: "nope" } })).status, 404);
  assert.equal((await callAdmin("POST", "resolve", { body: { id: noMail.id } })).status, 403, "admins only");
  await callAdmin("POST", "delete", { token, body: { id: noMail.id } });
});

test("approving a note with an email sends the writer a fixed-text email, then forgets the address", async () => {
  const token = await adminToken();
  const posted = await callGuestbook("POST", { body: {
    name: "Wendy", message: "Visit http://spam.example now", email: "wendy@example.org", altcha: await solvedPayload(),
  } });
  assert.equal(posted.status, 200, JSON.stringify(posted.body));
  const { body } = await callAdmin("GET", "entries", { token });
  const note = body.pending.find((e) => e.email === "wendy@example.org");
  assert.ok(note);
  const before = emails.length;
  const res = await callAdmin("POST", "approve", { token, body: { id: note.id } });
  assert.equal(res.body.emailed, true);
  assert.equal(emails.length, before + 1);
  assert.equal(emails.at(-1).to[0].email, "wendy@example.org");
  assert.doesNotMatch(JSON.stringify(emails.at(-1)), /spam|Wendy/);
  assert.doesNotMatch(JSON.stringify(res.body), /wendy@example\.org/);
  assert.doesNotMatch(JSON.stringify((await callGuestbook("GET")).body), /@/);
  // approving without an email: no email, emailed null
  const plain = await callGuestbook("POST", { body: { message: "no email", altcha: await solvedPayload() } });
  assert.equal(plain.status, 200);
  const p2 = (await callAdmin("GET", "entries", { token })).body.pending.find((e) => e.message === "no email");
  const r2 = await callAdmin("POST", "approve", { token, body: { id: p2.id } });
  assert.equal(r2.body.emailed, null);
  for (const id of [note.id, p2.id]) await callAdmin("POST", "delete", { token, body: { id } });
});
