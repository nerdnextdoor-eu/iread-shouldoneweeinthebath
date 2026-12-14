// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { solveChallenge } from "altcha-lib";
import { deriveKey } from "altcha-lib/algorithms/pbkdf2";
import { generateKeyPair, exportJWK, SignJWT, createLocalJWKSet } from "jose";
import {
  LIMITS, emptyBook, cleanName, cleanMessage, makeEntry, addPending, approve, remove,
  publicEntries, BookFullError, usedChallengeStore, makeRequest, addRequest, cleanEmail,
} from "../lib/guestbook.mjs";
import { newChallenge, checkSolution } from "../lib/captcha.mjs";
import { requireAdmin, NotAllowed } from "../lib/auth.mjs";
import { buildNotification, sendNotification } from "../lib/notify.mjs";

// ---------- messages ----------

test("names and messages are cleaned and capped", () => {
  assert.equal(cleanName("  Anna \u0007\n Smith  "), "Anna Smith");
  assert.equal(cleanName("x".repeat(100)).length, LIMITS.name);
  assert.equal(cleanName(undefined), "");
  assert.equal(cleanMessage("Hi\r\n\r\n\r\n\r\nthere\u0000!  "), "Hi\n\nthere !");
  assert.equal(cleanMessage(42), "");
});

test("length is counted in visible characters, so emoji count as one", () => {
  const msg = "🛁".repeat(LIMITS.message);
  const made = makeEntry({ message: msg });
  assert.ok(made.ok);
  assert.equal(Array.from(made.entry.message).length, LIMITS.message);
  assert.equal(makeEntry({ message: msg + "!" }).error, "too_long");
});

test("an empty message is refused; country is kept as a 2-letter code only", () => {
  assert.equal(makeEntry({ message: "   \n " }).error, "empty");
  assert.equal(makeEntry({ message: "hi", country: "gb<script>" }).entry.country, "XX");
  assert.equal(makeEntry({ message: "hi", country: "GB" }).entry.country, "GB");
});

test("approve moves a message to the top of the page; delete removes it anywhere", () => {
  let book = emptyBook();
  const a = makeEntry({ name: "A", message: "one" }, { id: "a" }).entry;
  const b = makeEntry({ name: "B", message: "two" }, { id: "b" }).entry;
  book = addPending(addPending(book, a), b);
  book = approve(book, "a");
  book = approve(book, "b");
  assert.deepEqual(book.pending, []);
  assert.deepEqual(book.approved.map((e) => e.id), ["b", "a"]);
  assert.equal(approve(book, "nope"), book);
  book = remove(book, "b");
  assert.deepEqual(book.approved.map((e) => e.id), ["a"]);
});

test("the page sees approved messages only, without ids or exact times", () => {
  let book = addPending(emptyBook(), makeEntry({ message: "secret" }, { id: "p" }).entry);
  book = addPending(book, makeEntry({ name: "Jo", message: "hello", country: "NL" }, { id: "q", now: new Date("2026-12-13T21:00:00Z") }).entry);
  book = approve(book, "q");
  assert.deepEqual(publicEntries(book), [{ name: "Jo", message: "hello", country: "NL", month: "2026-12" }]);
});

test("new messages are refused when too many are waiting", () => {
  let book = emptyBook();
  for (let i = 0; i < LIMITS.pending; i++) book = addPending(book, makeEntry({ message: "m" + i }, { id: String(i) }).entry);
  assert.throws(() => addPending(book, makeEntry({ message: "one more" }).entry), BookFullError);
});

test("a note's email is optional, checked, and dropped on approval", () => {
  assert.equal(makeEntry({ message: "hi", email: "nope" }).error, "email");
  assert.equal("email" in makeEntry({ message: "hi" }).entry, false);
  let book = addPending(emptyBook(), makeEntry({ message: "hi", email: "w@x.org" }, { id: "e" }).entry);
  assert.equal(book.pending[0].email, "w@x.org");
  book = approve(book, "e");
  assert.equal("email" in book.approved[0], false);
  assert.doesNotMatch(JSON.stringify(book), /w@x\.org/);
  assert.doesNotMatch(JSON.stringify(publicEntries(book)), /@/);
});

// ---------- contact / removal requests ----------

test("requests: message needed, email optional but must look like one", () => {
  assert.equal(makeRequest({ message: "  " }).error, "empty");
  assert.equal(makeRequest({ message: "remove mine", email: "not an email" }).error, "email");
  assert.equal(makeRequest({ message: "remove mine", email: "" }).request.email, "");
  const r = makeRequest({ about: "Anna, Dec 2026, 'My nan read'", message: "Please remove it", email: " a@b.co " }).request;
  assert.equal(r.email, "a@b.co");
  assert.equal(r.about, "Anna, Dec 2026, 'My nan read'");
  assert.equal(cleanEmail("x".repeat(250) + "@b.co"), null);
});

test("deleting a request removes it (and its email) without touching notes", () => {
  let book = addPending(emptyBook(), makeEntry({ message: "note" }, { id: "n" }).entry);
  book = addRequest(book, makeRequest({ message: "hi", email: "a@b.co" }, { id: "r" }).request);
  book = approve(book, "n");
  assert.equal(book.requests.length, 1, "approve keeps requests");
  book = remove(book, "r");
  assert.deepEqual(book.requests, []);
  assert.equal(book.approved.length, 1);
  assert.doesNotMatch(JSON.stringify(book), /a@b\.co/);
});

test("requests never reach the public page", () => {
  const book = addRequest(emptyBook(), makeRequest({ message: "secret", email: "a@b.co" }).request);
  assert.deepEqual(publicEntries(book), []);
});

test("too many open requests are refused", () => {
  let book = emptyBook();
  for (let i = 0; i < LIMITS.requests; i++) book = addRequest(book, makeRequest({ message: "m" }, { id: String(i) }).request);
  assert.throws(() => addRequest(book, makeRequest({ message: "one more" }).request), BookFullError);
});

// ---------- CAPTCHA ----------

// Minimal in-memory stand-in for the Blobs calls the replay store uses.
function memoryBlobs() {
  const data = new Map();
  return {
    async get(k) { return data.has(k) ? data.get(k) : null; },
    async set(k, v, opts = {}) {
      if (opts.onlyIfNew && data.has(k)) return { modified: false };
      data.set(k, v); return { modified: true };
    },
  };
}
const SECRET = "test-secret-not-used-anywhere";
const solve = async (challenge) => {
  const solution = await solveChallenge({ challenge, deriveKey });
  return btoa(JSON.stringify({ challenge, solution }));
};

test("a solved CAPTCHA passes once, and only once", async () => {
  const used = usedChallengeStore(memoryBlobs());
  const payload = await solve(await newChallenge(SECRET));
  assert.equal(await checkSolution(payload, SECRET, used), true);
  assert.equal(await checkSolution(payload, SECRET, used), false, "replay must fail");
});

test("CAPTCHA fails with a wrong secret, a tampered or expired challenge, or junk", async () => {
  const used = usedChallengeStore(memoryBlobs());
  const challenge = await newChallenge(SECRET);
  assert.equal(await checkSolution(await solve(challenge), "another-secret", used), false);

  const tampered = structuredClone(challenge);
  tampered.parameters.cost = 1;
  assert.equal(await checkSolution(await solve(tampered), SECRET, used), false);

  const old = await newChallenge(SECRET, Date.now() - 11 * 60_000);
  assert.equal(await checkSolution(await solve(old), SECRET, used), false);

  for (const junk of [undefined, "", "not-base64!", btoa("{}"), "x".repeat(20_000)]) {
    assert.equal(await checkSolution(junk, SECRET, used), false);
  }
});

// ---------- admin login token ----------

const DOMAIN = "example.eu.auth0.com";
const AUDIENCE = "https://iread.example/api/admin";
const ADMIN = "email|caroline";
const keysPromise = (async () => {
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256" };
  return { privateKey, keys: createLocalJWKSet({ keys: [jwk] }) };
})();

async function token({ sub = ADMIN, iss = `https://${DOMAIN}/`, aud = AUDIENCE, exp = "1h" } = {}) {
  const { privateKey } = await keysPromise;
  return new SignJWT({}).setProtectedHeader({ alg: "RS256", kid: "k1" })
    .setSubject(sub).setIssuer(iss).setAudience(aud).setIssuedAt().setExpirationTime(exp)
    .sign(privateKey);
}
async function check(authorization) {
  const { keys } = await keysPromise;
  const req = new Request("https://x/api/admin/entries", { headers: authorization ? { authorization } : {} });
  return requireAdmin(req, { domain: DOMAIN, audience: AUDIENCE, adminUserId: ADMIN, keys });
}

test("the admin's valid token is accepted", async () => {
  const claims = await check(`Bearer ${await token()}`);
  assert.equal(claims.sub, ADMIN);
});

test("tokens for anyone else, or wrong, expired or missing tokens are refused", async () => {
  const bad = [
    undefined,
    "Basic abc",
    `Bearer ${await token({ sub: "email|stranger" })}`,
    `Bearer ${await token({ aud: "https://other-api" })}`,
    `Bearer ${await token({ iss: "https://evil.auth0.com/" })}`,
    `Bearer ${await token({ exp: Math.floor(Date.now() / 1000) - 60 })}`,
    `Bearer ${(await token()).slice(0, -4)}abcd`, // tampered signature
  ];
  // An HS256 token signed with a guessable secret must never pass.
  const hs = await new SignJWT({}).setProtectedHeader({ alg: "HS256" }).setSubject(ADMIN)
    .setIssuer(`https://${DOMAIN}/`).setAudience(AUDIENCE).setExpirationTime("1h")
    .sign(new TextEncoder().encode("secret"));
  bad.push(`Bearer ${hs}`);
  for (const h of bad) await assert.rejects(check(h), NotAllowed, String(h).slice(0, 30));
});

test("missing settings refuse everyone", async () => {
  const req = new Request("https://x", { headers: { authorization: `Bearer ${await token()}` } });
  await assert.rejects(requireAdmin(req, { domain: DOMAIN, audience: AUDIENCE, adminUserId: "" }), NotAllowed);
});

// ---------- notification email ----------

test("the email nudges to the portal and contains no message text", async () => {
  const mail = buildNotification({ from: "noreply@notify.example", to: "admin@example", portalUrl: "https://x/admin/" });
  assert.match(mail.textContent, /https:\/\/x\/admin\//);
  let sent;
  const ok = await sendNotification({
    apiKey: "k", from: "f@x", to: "t@x", portalUrl: "https://x/admin/",
    fetchImpl: async (url, init) => { sent = { url, init }; return new Response("{}", { status: 201 }); },
  });
  assert.equal(ok, true);
  assert.equal(sent.url, "https://api.brevo.com/v3/smtp/email");
  assert.equal(sent.init.headers["api-key"], "k");
});

test("email problems never throw", async () => {
  assert.equal(await sendNotification({ apiKey: "", from: "f", to: "t" }), false);
  assert.equal(await sendNotification({
    apiKey: "k", from: "f", to: "t", portalUrl: "u", fetchImpl: async () => { throw new Error("offline"); },
  }), false);
});
