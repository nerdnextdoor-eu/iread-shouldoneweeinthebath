// ALTCHA proof-of-work CAPTCHA, self-hosted (https://altcha.org, MIT licence).
// The reader's browser solves a small puzzle in the background; we check the
// answer here. No cookies, no tracking, no third party.
//
// Settings follow altcha-lib's own example (docs/advanced-usage.md):
// PBKDF2/SHA-256, deterministic counter 5000-10000, 10-minute expiry, except the
// cost: 2000 instead of 5000. With 5000 one solve took ~6 s on one CPU core
// (measured 2026-12-13); 2000 takes ~2-3 s. Our own choice: moderation is the
// real filter, the puzzle only has to make mass posting expensive. The widget
// starts solving when the reader starts typing, so they rarely wait.
// verify() from the library's framework helper handles payload decoding and
// one-time use (docs/store.md); we give it a Blobs-backed store.

import { createChallenge, randomInt } from "altcha-lib";
import { deriveKey } from "altcha-lib/algorithms/pbkdf2";
import { deriveHmacKeySecret, verify } from "altcha-lib/frameworks/shared";

export const CHALLENGE_MINUTES = 10;
export const COST = 2_000;

export async function newChallenge(secret, now = Date.now()) {
  return createChallenge({
    algorithm: "PBKDF2/SHA-256",
    cost: COST,
    counter: randomInt(10_000, 5_000),
    deriveKey,
    expiresAt: new Date(now + CHALLENGE_MINUTES * 60_000),
    hmacSignatureSecret: secret,
    hmacKeySignatureSecret: await deriveHmacKeySecret(secret),
  });
}

// payload: the string the widget puts in its hidden "altcha" field.
// Returns true only for a valid, unexpired, not-yet-used solution.
export async function checkSolution(payload, secret, usedStore) {
  if (typeof payload !== "string" || payload.length > 10_000) return false;
  const result = await verify(payload, deriveKey, secret, await deriveHmacKeySecret(secret), usedStore);
  return !result.error && result.verification?.verified === true;
}
