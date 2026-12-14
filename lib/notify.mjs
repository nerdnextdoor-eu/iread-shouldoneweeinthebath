// Sends the "a message is waiting" email through Brevo's transactional email API:
// POST https://api.brevo.com/v3/smtp/email with the API key in the "api-key" header.
// https://developers.brevo.com/reference/send-transac-email
//
// The email deliberately contains no message text (nor a reader's email
// address): just a nudge to open the portal. That keeps spam links out of the inbox and reader data in one place.

export const BREVO_URL = "https://api.brevo.com/v3/smtp/email";

const SUBJECTS = {
  note: "A new guestbook message is waiting",
  request: "A new message via the privacy page is waiting",
};

export function buildNotification({ from, to, portalUrl, kind = "note" }) {
  const what = kind === "request"
    ? "Someone sent a message through the privacy page (for example, asking to remove a note)."
    : "Someone left a message in the guestbook of Should One Wee In The Bath?";
  return {
    sender: { name: "Guestbook", email: from },
    to: [{ email: to }],
    subject: SUBJECTS[kind] ?? SUBJECTS.note,
    textContent:
      `${what}\n\n` +
      `Read it here:\n${portalUrl}\n\n` +
      "(Sent automatically. Replies to this address are not read.)",
  };
}

// Sends one email through Brevo. Returns true when Brevo accepted it. Never throws.
// Logs one line either way (visible in Netlify's function logs), naming missing
// settings or quoting Brevo's error, but never the key or the recipient's address.
async function send(payload, { apiKey, fetchImpl = fetch }) {
  const missing = [
    !apiKey && "BREVO_API_KEY", !payload.sender.email && "MAIL_FROM", !payload.to[0].email && "recipient",
  ].filter(Boolean);
  if (missing.length) {
    console.warn(`guestbook email: not sent, missing ${missing.join(", ")}`);
    return false;
  }
  try {
    const res = await fetchImpl(BREVO_URL, {
      method: "POST",
      headers: { "api-key": apiKey, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(payload),
    });
    if (res.ok) {
      console.log(`guestbook email: sent "${payload.subject}" (Brevo ${res.status})`);
    } else {
      let detail = "";
      try { const b = await res.json(); detail = [b.code, b.message].filter(Boolean).join(": "); } catch {}
      console.error(`guestbook email: Brevo refused "${payload.subject}" (${res.status}) ${detail}`.trim());
    }
    return res.ok;
  } catch (err) {
    console.error(`guestbook email: could not reach Brevo (${err?.message ?? err})`);
    return false;
  }
}

// To the admin: something new is waiting. A failed email must not lose the
// reader's message, which is already saved.
export async function sendNotification({ apiKey, from, to, portalUrl, kind = "note", fetchImpl = fetch }) {
  return send(buildNotification({ from, to, portalUrl, kind }), { apiKey, fetchImpl });
}

// To a reader who left an email address on the privacy page, once the admin has
// dealt with their message. FIXED TEXT ONLY: nothing the reader typed is repeated,
// so the form can't be used to make our domain send someone else's words.
export function buildConfirmation({ from, to, siteUrl }) {
  return {
    sender: { name: "Should One Wee In The Bath?", email: from },
    to: [{ email: to }],
    subject: "Your message has been dealt with",
    textContent:
      "Hello,\n\n" +
      "Thank you for your message through the privacy page of Should One Wee In The Bath?\n" +
      "Caroline has read it and dealt with it. If you asked for a note to be removed,\n" +
      "it is no longer on the page.\n\n" +
      `${siteUrl}\n\n` +
      "Your message and this email address have now been deleted from our records.\n" +
      "(Sent automatically. Replies to this address are not read; to get in touch again,\n" +
      `use the form at ${siteUrl}privacy/)`,
  };
}

// To a note's writer who left an email address, once the note is approved.
// Fixed text only, for the same reason as above.
export function buildApproved({ from, to, siteUrl }) {
  return {
    sender: { name: "Should One Wee In The Bath?", email: from },
    to: [{ email: to }],
    subject: "Your note is on the page",
    textContent:
      "Hello,\n\n" +
      "Thank you for your note on Should One Wee In The Bath?\n" +
      "Caroline has read it, and it's now on the page:\n\n" +
      `${siteUrl}\n\n` +
      "Your email address has now been deleted from our records.\n" +
      "(Sent automatically. Replies to this address are not read. To have your note\n" +
      `removed later, use the form at ${siteUrl}privacy/)`,
  };
}

export async function sendApproved({ apiKey, from, to, siteUrl, fetchImpl = fetch }) {
  return send(buildApproved({ from, to, siteUrl }), { apiKey, fetchImpl });
}

export async function sendConfirmation({ apiKey, from, to, siteUrl, fetchImpl = fetch }) {
  return send(buildConfirmation({ from, to, siteUrl }), { apiKey, fetchImpl });
}
