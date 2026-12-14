// Guestbook logic, kept separate from Netlify so it can be tested locally.
//
// Everything lives in ONE JSON document in the Blobs store "guestbook"
// (key BOOK_KEY), so approve/delete are a single conditional write.
// Volume is tiny, so one document is plenty.
//
// Shape:
// {
//   pending:  [ entry, ... ],   // waiting for the admin, oldest first
//   approved: [ entry, ... ],   // shown on the page, newest first
//   requests: [ request, ... ]  // contact/removal requests from /privacy/, oldest first
// }
// entry   = { id, name, message, country, at, email? }   (at = ISO date/time)
//           email: optional, only while pending, so the writer can be told when the
//           note is approved. Never shown publicly; removed on approval or deletion.
// request = { id, about, message, email, at }    (email optional; gone when the request is deleted)
//
// Stored per message: the optional name, the message, the country code from
// Netlify's geolocation and the time. No email, no IP address, nothing on
// the reader's device.

import { cleanCountry } from "./tally.mjs";

export const STORE = "guestbook";
export const BOOK_KEY = "book-v1";
export const USED_PREFIX = "altcha-used/"; // one key per solved CAPTCHA (replay protection)

export const LIMITS = {
  name: 40,          // characters
  message: 280,      // characters
  pending: 100,      // new messages are refused while this many wait for approval
  approved: 500,     // oldest approved messages drop off beyond this
  shown: 20,         // messages returned to the page
  about: 200,        // request: which note it is about
  request: 1000,     // request: the message
  email: 254,        // request: optional reply address
  requests: 50,      // new requests are refused while this many are open
};

export function emptyBook() {
  return { pending: [], approved: [], requests: [] };
}

// Older documents (before requests existed) get the missing lists.
function normalise(book) {
  return { ...emptyBook(), ...(book ?? {}) };
}

// Removes control characters (keeps line breaks in messages), trims and caps length.
// Length is counted in characters as people see them (code points), so emoji count as one.
function cap(text, max) {
  return Array.from(text).slice(0, max).join("");
}

export function cleanName(name) {
  if (typeof name !== "string") return "";
  return cap(name.replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").replace(/\s+/g, " ").trim(), LIMITS.name).trim();
}

export function cleanMessage(message) {
  if (typeof message !== "string") return "";
  const text = message
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g, " ") // control chars except \n
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n") // at most one empty line
    .trim();
  return cap(text, LIMITS.message).trim();
}

// Validates a reader's submission. Returns { ok: true, entry } or { ok: false, error }.
export function makeEntry({ name, message, country, email }, { now = new Date(), id = crypto.randomUUID() } = {}) {
  if (typeof message === "string" && Array.from(message.trim()).length > LIMITS.message) {
    return { ok: false, error: "too_long" };
  }
  const text = cleanMessage(message);
  if (!text) return { ok: false, error: "empty" };
  const mail = cleanEmail(email);
  if (mail === null) return { ok: false, error: "email" };
  const entry = { id, name: cleanName(name), message: text, country: cleanCountry(country), at: now.toISOString() };
  if (mail) entry.email = mail;
  return { ok: true, entry };
}

export class BookFullError extends Error {}

export function addPending(book, entry) {
  if (book.pending.length >= LIMITS.pending) throw new BookFullError("Too many messages waiting");
  return { ...book, pending: [...book.pending, entry] };
}

// Moves a pending entry to the top of the approved list. Unknown id: unchanged.
// The writer's email address (if any) is dropped here: it is only kept until approval.
export function approve(book, id) {
  const found = book.pending.find((e) => e.id === id);
  if (!found) return book;
  const { email, ...entry } = found;
  return {
    ...book,
    pending: book.pending.filter((e) => e.id !== id),
    approved: [entry, ...book.approved].slice(0, LIMITS.approved),
  };
}

// Deletes a note or a request, wherever it is. Unknown id: unchanged.
export function remove(book, id) {
  return {
    pending: book.pending.filter((e) => e.id !== id),
    approved: book.approved.filter((e) => e.id !== id),
    requests: book.requests.filter((e) => e.id !== id),
  };
}

// ---- Contact / removal requests (from /privacy/) ----

function cleanBlock(text, max) {
  if (typeof text !== "string") return "";
  const t = text
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return cap(t, max).trim();
}

// Deliberately simple: one @, something on both sides, a dot in the domain, no spaces.
export function cleanEmail(email) {
  if (typeof email !== "string") return "";
  const e = email.trim();
  if (!e) return "";
  if (e.length > LIMITS.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) return null; // null = invalid
  return e;
}

// Returns { ok: true, request } or { ok: false, error }.
export function makeRequest({ about, message, email }, { now = new Date(), id = crypto.randomUUID() } = {}) {
  const text = cleanBlock(message, LIMITS.request);
  if (!text) return { ok: false, error: "empty" };
  const mail = cleanEmail(email);
  if (mail === null) return { ok: false, error: "email" };
  return {
    ok: true,
    request: { id, about: cleanBlock(about, LIMITS.about), message: text, email: mail, at: now.toISOString() },
  };
}

export function addRequest(book, request) {
  if (book.requests.length >= LIMITS.requests) throw new BookFullError("Too many open requests");
  return { ...book, requests: [...book.requests, request] };
}

// What the public page gets: approved messages only, newest first, month precision.
export function publicEntries(book, limit = LIMITS.shown) {
  return book.approved.slice(0, limit).map(({ name, message, country, at }) => ({
    name,
    message,
    country,
    month: at.slice(0, 7), // "2026-12"
  }));
}

// Read-modify-write with conditional writes and retries (same pattern as the counter).
export async function updateBook(store, change, { retries = 10 } = {}) {
  for (let attempt = 0; attempt < retries; attempt++) {
    const current = await store.getWithMetadata(BOOK_KEY, { type: "json" });
    const next = change(normalise(current?.data));
    const result = current
      ? await store.setJSON(BOOK_KEY, next, { onlyIfMatch: current.etag })
      : await store.setJSON(BOOK_KEY, next, { onlyIfNew: true });
    if (result.modified) return next;
    await new Promise((r) => setTimeout(r, 20 + Math.random() * 80 * (attempt + 1)));
  }
  throw new Error("Too much contention");
}

export async function readBook(store) {
  return normalise(await store.get(BOOK_KEY, { type: "json" }));
}

// ALTCHA replay store backed by Blobs: a solved challenge can be used once.
// setIfAbsent is atomic thanks to onlyIfNew. Values hold the expiry time so
// old keys can be cleaned up.
export function usedChallengeStore(store, { ttlMs = 15 * 60 * 1000, now = () => Date.now() } = {}) {
  return {
    get: async (key) => (await store.get(USED_PREFIX + key)) !== null,
    set: async (key) => store.set(USED_PREFIX + key, String(now() + ttlMs)),
    setIfAbsent: async (key) => {
      const result = await store.set(USED_PREFIX + key, String(now() + ttlMs), { onlyIfNew: true });
      return result.modified;
    },
  };
}

// Deletes replay-protection keys whose challenge has expired.
export async function cleanUsedChallenges(store, now = Date.now()) {
  const { blobs } = await store.list({ prefix: USED_PREFIX });
  let removed = 0;
  for (const { key } of blobs) {
    const expires = Number(await store.get(key));
    if (!expires || expires < now) {
      await store.delete(key);
      removed++;
    }
  }
  return removed;
}
