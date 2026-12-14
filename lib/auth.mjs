// Checks that a request to /api/admin comes from the one admin.
//
// The admin page logs in with Auth0 and sends an ACCESS token for our API
// (Auth0: "Do not use ID tokens to gain access to an API",
// https://auth0.com/docs/secure/tokens). We verify it the way Auth0 describes:
// RS256 signature against the tenant's public keys (JWKS), the expected issuer,
// audience and expiry. Then we allow exactly one user: ADMIN_USER_ID, the
// user's ID from the Auth0 dashboard (Users > the user > user_id).
import { createRemoteJWKSet, jwtVerify } from "jose";

const keySets = new Map(); // one cached key set per Auth0 domain

function keySet(domain) {
  if (!keySets.has(domain)) {
    keySets.set(domain, createRemoteJWKSet(new URL(`https://${domain}/.well-known/jwks.json`)));
  }
  return keySets.get(domain);
}

// For automated tests only: use a local key set instead of fetching the real one.
export function useKeysForTesting(domain, keys) {
  keySets.set(domain, keys);
}

export class NotAllowed extends Error {}

// Returns the verified token claims, or throws NotAllowed.
export async function requireAdmin(req, { domain, audience, adminUserId, keys }) {
  if (!domain || !audience || !adminUserId) throw new NotAllowed("auth not configured");
  const header = req.headers.get("authorization") || "";
  const match = /^Bearer ([A-Za-z0-9._-]+)$/.exec(header);
  if (!match) throw new NotAllowed("no token");
  let payload;
  try {
    ({ payload } = await jwtVerify(match[1], keys ?? keySet(domain), {
      issuer: `https://${domain}/`,
      audience,
      algorithms: ["RS256"],
    }));
  } catch {
    throw new NotAllowed("invalid token");
  }
  if (payload.sub !== adminUserId) throw new NotAllowed("not the admin");
  return payload;
}
