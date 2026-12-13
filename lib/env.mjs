// Reads an environment variable set in Netlify (Site configuration > Environment
// variables, scope "Functions"). Netlify.env.get() is the Netlify way; process.env
// is the fallback so the same code runs in local tests.
export function env(name) {
  return globalThis.Netlify?.env?.get(name) ?? process.env[name];
}

export function guestbookEnabled() {
  return env("GUESTBOOK_ENABLED") === "true";
}
